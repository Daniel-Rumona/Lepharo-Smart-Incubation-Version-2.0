import React, { useEffect, useMemo, useState } from 'react'
import { Alert, App, Button, Select, Tag, Typography } from 'antd'
import dayjs from 'dayjs'
import {
    allowedDepartmentIds,
    callableErrorMessage,
    isAdminRole,
    isHodGrantableRole,
    isHodRole,
    setUserDepartmentAccess
} from '@/services/departmentAccessApi'

const { Text } = Typography

/*
 * "Other departments" in the user editor: the departments a staff member may
 * switch into from their account menu. Admins choose from every department;
 * an HOD from the departments they hold, for coordinators, employees and
 * receptionists in their departments. The server checks the same rules
 * (functions/src/departmentAccessLogic.ts) and records who gave what.
 */

type Person = Record<string, any> & { id: string }
type Department = { id: string; name?: string }

const NON_STAFF = ['incubatee', 'sme', 'applicant', 'participant', 'funder', 'government', 'investor', 'guest', 'learner']
const isStaff = (person: Person) =>
    !person.participantId && !NON_STAFF.includes(String(person.role || '').toLowerCase().replace(/[\s_-]+/g, ''))

const toDate = (value: any) => (value?.toDate ? value.toDate() : value ? new Date(value) : null)

/** Whether `me` may manage `target`'s departments at all; mirrors the server. */
export const canManageDepartmentAccess = (me: Person | null | undefined, target: Person | null | undefined) => {
    if (!me || !target || !isStaff(target) || !target.departmentId) return false
    if (isAdminRole(me.role)) return true
    if (!isHodRole(me.role) || me.id === target.id || me.uid === target.id) return false
    if (!isHodGrantableRole(target.role)) return false
    const held = allowedDepartmentIds(me)
    return allowedDepartmentIds(target).some(id => held.includes(id))
}

export const DepartmentAccessSection: React.FC<{
    me: Person
    target: Person
    departments: Department[]
    /** Everyone loaded on the page, to name who gave each department. */
    people: Person[]
}> = ({ me, target, departments, people }) => {
    const { message } = App.useApp()
    const admin = isAdminRole(me.role)
    const held = allowedDepartmentIds(me)
    const current = String(target.departmentId || '')
    const nameOf = (id: string) => departments.find(d => d.id === id)?.name || id

    const extras = useMemo(
        () => allowedDepartmentIds(target).filter(id => id !== current),
        [target, current]
    )
    // An HOD sees, but can't change, departments outside their own.
    const lockedExtras = admin ? [] : extras.filter(id => !held.includes(id))
    const options = departments
        .filter(d => d.id !== current && (admin || held.includes(d.id)))
        .map(d => ({ value: d.id, label: d.name || d.id }))

    const [selected, setSelected] = useState<string[]>([])
    const [saving, setSaving] = useState(false)
    const editableExtras = useMemo(() => extras.filter(id => admin || held.includes(id)), [extras, admin, held.join('|')])
    useEffect(() => setSelected(editableExtras), [editableExtras.join('|')])

    const dirty = [...selected].sort().join('|') !== [...editableExtras].sort().join('|')

    const save = async () => {
        setSaving(true)
        try {
            const result = await setUserDepartmentAccess({
                userId: target.id,
                departmentIds: [current, ...selected, ...lockedExtras]
            })
            const parts = [
                result.added.length ? `added ${result.added.map(nameOf).join(', ')}` : '',
                result.removed.length ? `removed ${result.removed.map(nameOf).join(', ')}` : ''
            ].filter(Boolean)
            message.success(parts.length ? `Departments updated: ${parts.join('; ')}.` : 'No changes to save.')
        } catch (error) {
            message.error(callableErrorMessage(error, "Couldn't update departments. Please try again."))
        } finally {
            setSaving(false)
        }
    }

    const grants: Record<string, any> = target.departmentGrants || {}
    const grantNote = (id: string) => {
        const grant = grants[id]
        if (!grant) return null
        const granter = people.find(p => p.id === grant.grantedBy)
        const when = toDate(grant.grantedAt)
        // An HOD's grant outlives their own access only until an admin decides.
        const stale = !!granter && !isAdminRole(granter.role) && !allowedDepartmentIds(granter).includes(id)
        return { by: grant.grantedByName || granter?.name || 'someone', when, stale }
    }
    const staleGrants = extras.filter(id => grantNote(id)?.stale)

    return (
        <section className='user-editor-section'>
            <div className='user-editor-section-head'>
                <div className='user-editor-section-title'>Other departments</div>
                <div className='user-editor-section-hint'>
                    Departments {target.name?.split(' ')[0] || 'they'} can switch to from their account menu, one at a
                    time. They're working in <strong>{nameOf(current)}</strong> now.
                    {!admin && ' You can give or remove the departments you hold yourself.'}
                </div>
            </div>

            <Select
                mode='multiple'
                allowClear
                style={{ width: '100%' }}
                placeholder={options.length ? 'Choose departments' : 'No other departments you can give'}
                value={selected}
                onChange={setSelected}
                options={options}
                optionFilterProp='label'
                disabled={saving || !options.length}
                aria-label='Other departments'
            />

            {lockedExtras.length > 0 && (
                <div style={{ marginTop: 8 }}>
                    <Text type='secondary' style={{ fontSize: 12 }}>
                        Also has (only an admin can change):{' '}
                    </Text>
                    {lockedExtras.map(id => (
                        <Tag key={id}>{nameOf(id)}</Tag>
                    ))}
                </div>
            )}

            {extras.length > 0 && (
                <ul style={{ margin: '10px 0 0', paddingInlineStart: 18, fontSize: 12 }}>
                    {extras.map(id => {
                        const note = grantNote(id)
                        return (
                            <li key={id}>
                                <Text type='secondary' style={{ fontSize: 12 }}>
                                    <strong>{nameOf(id)}</strong>
                                    {note
                                        ? ` · given by ${note.by}${note.when ? ` on ${dayjs(note.when).format('D MMM YYYY')}` : ''}`
                                        : ''}
                                </Text>
                                {note?.stale && (
                                    <Tag color='warning' style={{ marginInlineStart: 6 }}>
                                        {note.by} no longer has this department
                                    </Tag>
                                )}
                            </li>
                        )
                    })}
                </ul>
            )}

            {admin && staleGrants.length > 0 && (
                <Alert
                    type='warning'
                    showIcon
                    style={{ marginTop: 10, borderRadius: 10 }}
                    message='Check these are still needed'
                    description={`The person who gave ${staleGrants.map(nameOf).join(', ')} no longer has ${staleGrants.length === 1 ? 'that department' : 'those departments'}. Remove it here if it should go.`}
                />
            )}

            <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                <Button type='primary' ghost onClick={save} loading={saving} disabled={!dirty}>
                    Save departments
                </Button>
            </div>
        </section>
    )
}

export default DepartmentAccessSection
