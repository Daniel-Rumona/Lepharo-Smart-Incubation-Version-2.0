import React, { useEffect, useMemo, useState } from 'react'
import { Alert, Button, Collapse, Empty, Form, Input, InputNumber, List, Modal, Select, Space, Tag, Typography, message } from 'antd'
import { LockOutlined, SettingOutlined, UnlockOutlined } from '@ant-design/icons'
import { collection, doc, getDoc, onSnapshot, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '@/firebase'
import { useDepartmentRoles } from '@/services/departmentRoles'
import { expectedDepartmentsFor, normalizeEngagementSettings } from '@/lib/smeEngagement'
import type { SmeRow } from './participantsData'
import { ExitCaseSection } from './ExitCaseSection'

/**
 * Department access for one SME: who froze its services and why, how it is
 * engaging with the departments its programme expects, and the freeze, lift
 * and settings actions. The writes go through functions/src/smeServiceFreeze.ts.
 */

export const FREEZE_CATEGORIES = [
    { value: 'non_response', label: 'Not responding' },
    { value: 'non_cooperation', label: 'Refusing to participate / not cooperating' },
    { value: 'compliance', label: 'Outstanding compliance' },
    { value: 'conduct', label: 'Conduct' },
    { value: 'other', label: 'Other' }
]
const categoryLabel = (value?: string) => FREEZE_CATEGORIES.find(c => c.value === value)?.label || value || 'Other'

type Freeze = {
    id: string
    scope?: 'department' | 'all'
    departmentId?: string | null
    departmentName?: string
    category?: string
    reason?: string
    status?: 'active' | 'lifted'
    frozenByName?: string
    frozenAt?: any
    liftedByName?: string
    liftedAt?: any
    liftReason?: string
}

const toDate = (value: any) => (value?.toDate ? value.toDate() : value ? new Date(value) : null)
const when = (value: any) => toDate(value)?.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' }) || ''
const errorText = (error: any, fallback: string) => String(error?.message || fallback).replace(/^FirebaseError:\s*/, '')

type Props = {
    row: SmeRow
    viewerDepartmentId: string
    viewerIsRom: boolean
    viewerIsAdmin: boolean
    viewerIsCoordinator: boolean
    onChanged: () => Promise<void> | void
}

export const ServiceAccessSection: React.FC<Props> = ({ row, viewerDepartmentId, viewerIsRom, viewerIsAdmin, viewerIsCoordinator, onChanged }) => {
    const { departments, nameOf } = useDepartmentRoles()
    const [freezes, setFreezes] = useState<Freeze[]>([])
    const [loading, setLoading] = useState(true)
    const [freezeOpen, setFreezeOpen] = useState<null | 'department' | 'all'>(null)
    const [liftTarget, setLiftTarget] = useState<Freeze | null>(null)
    const [settingsOpen, setSettingsOpen] = useState(false)
    const [busy, setBusy] = useState(false)
    const [freezeForm] = Form.useForm()
    const [liftForm] = Form.useForm()

    useEffect(() => {
        setLoading(true)
        return onSnapshot(
            query(collection(db, 'smeServiceFreezes'), where('applicationId', '==', row.appId)),
            snap => {
                setFreezes(snap.docs
                    .map(d => ({ id: d.id, ...(d.data() as any) }) as Freeze)
                    .sort((a, b) => (toDate(b.frozenAt)?.getTime() || 0) - (toDate(a.frozenAt)?.getTime() || 0)))
                setLoading(false)
            },
            () => setLoading(false)
        )
    }, [row.appId])

    const active = freezes.filter(f => f.status !== 'lifted')
    const lifted = freezes.filter(f => f.status === 'lifted')
    const exited = row.incubationStatus === 'Exited'
    const ownFrozen = active.some(f => f.scope !== 'all' && f.departmentId === viewerDepartmentId)
    const allFrozen = active.some(f => f.scope === 'all')
    const canFreezeOwn = !exited && (!!viewerDepartmentId || viewerIsAdmin)
    const canFreezeAll = !exited && (viewerIsRom || viewerIsAdmin) && !allFrozen
    const canLift = (freeze: Freeze) => viewerIsRom || viewerIsAdmin ||
        (freeze.scope !== 'all' && !!viewerDepartmentId && freeze.departmentId === viewerDepartmentId)

    const engagement = row.departmentEngagement
    const stateOf = (departmentId: string) => {
        if (active.some(f => f.scope !== 'all' && f.departmentId === departmentId)) return { label: 'Frozen', color: 'red' }
        if (engagement?.neglectedDepartmentIds?.includes(departmentId)) return { label: 'Neglected', color: 'orange' }
        if (engagement?.notStartedDepartmentIds?.includes(departmentId)) return { label: 'No work yet', color: 'default' }
        if (engagement?.engagedDepartmentIds?.includes(departmentId)) return { label: 'Engaged', color: 'green' }
        return { label: 'Not checked yet', color: 'default' }
    }

    const submitFreeze = async () => {
        const values = await freezeForm.validateFields().catch(() => null)
        if (!values) return
        setBusy(true)
        try {
            await httpsCallable(functions, 'freezeSmeServices')({
                applicationId: row.appId,
                category: values.category,
                reason: values.reason,
                allServices: freezeOpen === 'all',
                departmentId: values.departmentId
            })
            message.success(freezeOpen === 'all' ? 'All services frozen. ROM has been told.' : 'Services frozen. ROM has been told.')
            setFreezeOpen(null)
            freezeForm.resetFields()
            await onChanged()
        } catch (error: any) {
            message.error(errorText(error, 'Unable to freeze services.'))
        } finally { setBusy(false) }
    }

    const submitLift = async () => {
        if (!liftTarget) return
        const values = await liftForm.validateFields().catch(() => null)
        if (!values) return
        setBusy(true)
        try {
            await httpsCallable(functions, 'liftSmeServiceFreeze')({ freezeId: liftTarget.id, reason: values.reason })
            message.success('Freeze lifted.')
            setLiftTarget(null)
            liftForm.resetFields()
            await onChanged()
        } catch (error: any) {
            message.error(errorText(error, 'Unable to lift the freeze.'))
        } finally { setBusy(false) }
    }

    const expected = engagement?.expectedDepartmentIds || []

    return (
        <div className='ptx-access'>
            {exited && <Alert type='info' showIcon style={{ marginBottom: 12 }} message='This SME has exited. Its freezes are kept as history.' />}
            {engagement?.freezeExit && !exited && (
                <Alert type='warning' showIcon style={{ marginBottom: 12 }}
                    message={`${engagement.flagReasons?.[0] || 'Department freezes'}: this SME is a Potential Exit.`}
                    description='It stays in Potential Exit until enough freezes are lifted.' />
            )}
            {!engagement?.freezeExit && (engagement?.flagReasons?.length || 0) > 0 && !exited && (
                <Alert type='info' showIcon style={{ marginBottom: 12 }} message={engagement?.flagReasons?.join(' · ')} />
            )}

            <Space wrap style={{ marginBottom: 12 }}>
                {canFreezeOwn && !(ownFrozen && !viewerIsAdmin) && (
                    <Button danger icon={<LockOutlined />} onClick={() => { freezeForm.resetFields(); setFreezeOpen('department') }}>
                        {viewerDepartmentId ? `Freeze ${nameOf(viewerDepartmentId, 'my department')} services` : 'Freeze a department\'s services'}
                    </Button>
                )}
                {canFreezeAll && (
                    <Button danger type='primary' icon={<LockOutlined />} onClick={() => { freezeForm.resetFields(); setFreezeOpen('all') }}>
                        Freeze all services
                    </Button>
                )}
                {(viewerIsRom || viewerIsAdmin) && (
                    <Button icon={<SettingOutlined />} onClick={() => setSettingsOpen(true)}>Engagement settings</Button>
                )}
            </Space>

            <Typography.Title level={5} style={{ marginTop: 0 }}>Active freezes</Typography.Title>
            <List
                loading={loading}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description='No department has frozen this SME.' /> }}
                dataSource={active}
                renderItem={freeze => (
                    <List.Item actions={canLift(freeze) ? [
                        <Button key='lift' size='small' icon={<UnlockOutlined />} onClick={() => { liftForm.resetFields(); setLiftTarget(freeze) }}>Lift</Button>
                    ] : []}>
                        <List.Item.Meta
                            title={<Space wrap><Tag color='red'>{freeze.scope === 'all' ? 'All services' : freeze.departmentName || nameOf(freeze.departmentId)}</Tag>{categoryLabel(freeze.category)}</Space>}
                            description={<>
                                <div>{freeze.reason}</div>
                                <Typography.Text type='secondary'>Frozen by {freeze.frozenByName || 'staff'} on {when(freeze.frozenAt)}</Typography.Text>
                            </>}
                        />
                    </List.Item>
                )}
            />

            <Typography.Title level={5}>Expected departments</Typography.Title>
            {expected.length ? (
                <>
                    <Typography.Paragraph type='secondary' style={{ marginBottom: 8 }}>
                        {engagement?.freezeThreshold
                            ? `Potential Exit when ${engagement.freezeThreshold} of ${expected.length} freeze this SME.`
                            : null}
                        {engagement?.checkedAt ? ` Checked ${when(engagement.checkedAt)}.` : ''}
                    </Typography.Paragraph>
                    <Space wrap>
                        {expected.map(id => {
                            const state = stateOf(id)
                            return <Tag key={id} color={state.color}>{nameOf(id, id)}: {state.label}</Tag>
                        })}
                    </Space>
                </>
            ) : (
                <Typography.Paragraph type='secondary'>
                    No expected departments are set for this programme yet
                    {(viewerIsRom || viewerIsAdmin) ? '. Use Engagement settings to choose them.' : '. ROM sets them.'}
                </Typography.Paragraph>
            )}

            {lifted.length > 0 && (
                <Collapse ghost style={{ marginTop: 12 }} items={[{
                    key: 'history',
                    label: `Freeze history (${lifted.length})`,
                    children: (
                        <List size='small' dataSource={lifted} renderItem={freeze => (
                            <List.Item>
                                <List.Item.Meta
                                    title={<Space wrap><Tag>{freeze.scope === 'all' ? 'All services' : freeze.departmentName || nameOf(freeze.departmentId)}</Tag>{categoryLabel(freeze.category)}</Space>}
                                    description={<>
                                        <div>{freeze.reason}</div>
                                        <Typography.Text type='secondary'>
                                            Frozen by {freeze.frozenByName || 'staff'} on {when(freeze.frozenAt)} · lifted by {freeze.liftedByName || 'staff'} on {when(freeze.liftedAt)}{freeze.liftReason ? `: ${freeze.liftReason}` : ''}
                                        </Typography.Text>
                                    </>}
                                />
                            </List.Item>
                        )} />
                    )
                }]} />
            )}

            <Modal
                title={freezeOpen === 'all' ? `Freeze all services: ${row.companyName}` : `Freeze services: ${row.companyName}`}
                open={!!freezeOpen}
                onCancel={() => { if (!busy) setFreezeOpen(null) }}
                onOk={() => void submitFreeze()}
                okText='Freeze'
                okButtonProps={{ danger: true }}
                confirmLoading={busy}
                maskClosable={!busy}
            >
                <Typography.Paragraph>
                    {freezeOpen === 'all'
                        ? 'The SME keeps its login but cannot use any programme service until the freeze is lifted. It becomes a Potential Exit.'
                        : 'The SME cannot request or use this department\'s services until the freeze is lifted. ROM is told and can lift it at once. When enough of the programme\'s expected departments freeze an SME, it becomes a Potential Exit.'}
                </Typography.Paragraph>
                <Form form={freezeForm} layout='vertical'>
                    {freezeOpen === 'department' && viewerIsAdmin && (
                        <Form.Item name='departmentId' label='Department' initialValue={viewerDepartmentId || undefined} rules={[{ required: true, message: 'Choose the department.' }]}>
                            <Select showSearch optionFilterProp='label' options={departments.filter(d => d.isActive !== false).map(d => ({ value: d.id, label: d.name || d.id }))} />
                        </Form.Item>
                    )}
                    <Form.Item name='category' label='Why' rules={[{ required: true, message: 'Choose a reason.' }]}>
                        <Select options={FREEZE_CATEGORIES} />
                    </Form.Item>
                    <Form.Item name='reason' label='Details (staff only)' rules={[{ required: true, whitespace: true, min: 5, message: 'Describe what happened (at least 5 characters).' }, { max: 1000 }]}>
                        <Input.TextArea rows={3} maxLength={1000} showCount />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                title={`Lift freeze: ${liftTarget?.scope === 'all' ? 'All services' : liftTarget?.departmentName || ''}`}
                open={!!liftTarget}
                onCancel={() => { if (!busy) setLiftTarget(null) }}
                onOk={() => void submitLift()}
                okText='Lift freeze'
                confirmLoading={busy}
                maskClosable={!busy}
            >
                <Form form={liftForm} layout='vertical'>
                    <Form.Item name='reason' label='Why is it lifted?' rules={[{ required: true, whitespace: true, min: 3, message: 'Give a reason.' }, { max: 1000 }]}>
                        <Input.TextArea rows={3} maxLength={1000} showCount />
                    </Form.Item>
                </Form>
            </Modal>

            <ExitCaseSection row={row} viewerIsRom={viewerIsRom} viewerIsAdmin={viewerIsAdmin} viewerIsCoordinator={viewerIsCoordinator} onChanged={onChanged} />

            <EngagementSettingsModal
                open={settingsOpen}
                programId={row.programId}
                onClose={() => setSettingsOpen(false)}
                onSaved={onChanged}
            />
        </div>
    )
}

const SHARE_OPTIONS = [
    { value: 0.25, label: 'A quarter' },
    { value: 1 / 3, label: 'A third' },
    { value: 0.5, label: 'Half' },
    { value: 2 / 3, label: 'Two thirds' },
    { value: 0.75, label: 'Three quarters' },
    { value: 1, label: 'All of them' }
]

const EngagementSettingsModal: React.FC<{ open: boolean; programId?: string; onClose: () => void; onSaved: () => Promise<void> | void }> = ({ open, programId, onClose, onSaved }) => {
    const { departments } = useDepartmentRoles()
    const [form] = Form.useForm()
    const [busy, setBusy] = useState(false)
    const [usesDefault, setUsesDefault] = useState(false)
    const options = useMemo(
        () => departments.filter(d => d.isActive !== false).map(d => ({ value: d.id, label: d.name || d.id })),
        [departments]
    )

    useEffect(() => {
        if (!open) return
        getDoc(doc(db, 'systemSettings', 'smeEngagement')).then(snap => {
            const settings = normalizeEngagementSettings(snap.data())
            const own = programId ? settings.programs[programId] : undefined
            setUsesDefault(!own?.length)
            const share = SHARE_OPTIONS.reduce((best, o) => Math.abs(o.value - settings.freezeShare) < Math.abs(best.value - settings.freezeShare) ? o : best)
            form.setFieldsValue({
                departmentIds: expectedDepartmentsFor(settings, programId),
                freezeShare: share.value,
                neglectDays: settings.neglectDays
            })
        }).catch(() => message.error('Unable to load the engagement settings.'))
    }, [open, programId, form])

    const save = async () => {
        const values = await form.validateFields().catch(() => null)
        if (!values) return
        setBusy(true)
        try {
            const result: any = await httpsCallable(functions, 'saveSmeEngagementSettings')({ programId: programId || '', ...values })
            message.success(result?.data?.refreshed ? `Saved. ${result.data.refreshed} SMEs re-checked.` : 'Saved. SMEs are re-checked daily.')
            onClose()
            await onSaved()
        } catch (error: any) {
            message.error(errorText(error, 'Unable to save the settings.'))
        } finally { setBusy(false) }
    }

    return (
        <Modal title='Department engagement settings' open={open} onCancel={() => { if (!busy) onClose() }} onOk={() => void save()} okText='Save' confirmLoading={busy} destroyOnClose>
            <Typography.Paragraph type='secondary'>
                {programId
                    ? usesDefault
                        ? 'This programme uses the default list. Saving here gives it its own list.'
                        : 'These departments apply to this programme only.'
                    : 'These departments apply to programmes without their own list.'}
                {' '}The share and neglect period apply to every programme.
            </Typography.Paragraph>
            <Form form={form} layout='vertical'>
                <Form.Item name='departmentIds' label='Departments every SME should work with'>
                    <Select mode='multiple' allowClear showSearch optionFilterProp='label' options={options} placeholder='Choose departments' />
                </Form.Item>
                <Form.Item name='freezeShare' label='Potential Exit when frozen by' rules={[{ required: true }]}>
                    <Select options={SHARE_OPTIONS.map(o => ({ value: o.value, label: `${o.label} of these departments` }))} />
                </Form.Item>
                <Form.Item name='neglectDays' label='Flag a department as neglected after (days without participation, while the SME is active elsewhere)' rules={[{ required: true }]}>
                    <InputNumber min={7} max={365} style={{ width: '100%' }} />
                </Form.Item>
            </Form>
        </Modal>
    )
}
