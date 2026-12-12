import React, { useMemo, useState } from 'react'
import {
    Alert,
    Button,
    Checkbox,
    Drawer,
    Empty,
    Form,
    Input,
    InputNumber,
    Modal,
    Popconfirm,
    Space,
    Tag,
    Typography,
    message
} from 'antd'
import { DeleteOutlined, EditOutlined, FileAddOutlined } from '@ant-design/icons'
import { complianceTitleKey } from '@/services/complianceResolver'
import {
    addDepartmentComplianceDocument,
    removeDepartmentComplianceDocument,
    updateDepartmentComplianceDocument
} from '@/services/complianceAccessApi'

const { Text, Paragraph } = Typography

type Requirement = {
    id: string
    title: string
    type?: 'upload' | 'agreement'
    presetId?: string
    hasExpiry?: boolean
    expiryMonths?: number | null
    ownerDepartmentId?: string | null
    access?: 'manage' | 'view' | 'status'
    addedByDepartmentId?: string
    description?: string
}

const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
const keyOf = (requirement: Requirement) => `upload:${slug(requirement.presetId || requirement.id || requirement.title)}`

/**
 * Documents a department asks every SME in the programme for, on top of the
 * project admin's list. They count towards each SME's compliance like any
 * other document, and the department manages them.
 */
export const DepartmentDocumentsDrawer: React.FC<{
    open: boolean
    onClose: () => void
    programId: string
    programName: string
    departmentName: string
    /** The programme's documents this department can see, with ownership resolved. */
    requirements: Requirement[]
    /** Every title on the programme's list, agreements included, for the duplicate check. */
    allProgrammeTitles: string[]
    /** The department and its parents. */
    ownLineage: string[]
    departmentNameOf: (id: string) => string
    onChanged: () => void
}> = ({
    open,
    onClose,
    programId,
    programName,
    departmentName,
    requirements,
    allProgrammeTitles,
    ownLineage,
    departmentNameOf,
    onChanged
}) => {
    const [editing, setEditing] = useState<Requirement | 'new' | null>(null)
    const [saving, setSaving] = useState(false)
    const [removing, setRemoving] = useState<string | null>(null)
    const [form] = Form.useForm()
    const title = Form.useWatch('title', form) as string | undefined
    const hasExpiry = Form.useWatch('hasExpiry', form) as boolean | undefined

    const ours = useMemo(
        () => requirements.filter(item =>
            (item.type ?? 'upload') === 'upload' &&
            !!item.addedByDepartmentId &&
            ownLineage.includes(item.addedByDepartmentId)
        ),
        [requirements, ownLineage]
    )

    // The document already on the list under this name, if any.
    const duplicate = useMemo(() => {
        const wanted = complianceTitleKey(title)
        if (!wanted || wanted.length < 3) return null
        const editingKey = editing && editing !== 'new' ? keyOf(editing) : null
        const match = requirements.find(item =>
            complianceTitleKey(item.title) === wanted && keyOf(item) !== editingKey
        )
        if (match) return match
        const otherTitle = allProgrammeTitles.find(item =>
            complianceTitleKey(item) === wanted &&
            !(editing && editing !== 'new' && complianceTitleKey(editing.title) === wanted)
        )
        return otherTitle ? { id: otherTitle, title: otherTitle } as Requirement : null
    }, [title, requirements, allProgrammeTitles, editing])

    const openEditor = (item: Requirement | 'new') => {
        form.resetFields()
        form.setFieldsValue(item === 'new'
            ? { title: '', description: '', hasExpiry: false, expiryMonths: null }
            : {
                title: item.title,
                description: item.description || '',
                hasExpiry: item.hasExpiry === true,
                expiryMonths: item.expiryMonths ?? null
            })
        setEditing(item)
    }

    const save = async () => {
        const values = await form.validateFields()
        if (duplicate) return
        setSaving(true)
        try {
            const input = {
                programId,
                title: String(values.title).trim(),
                description: String(values.description || '').trim(),
                hasExpiry: values.hasExpiry === true,
                expiryMonths: values.hasExpiry ? values.expiryMonths : null
            }
            if (editing === 'new') {
                await addDepartmentComplianceDocument(input)
                message.success(`${input.title} added. Every SME in ${programName} now needs it.`)
            } else if (editing) {
                await updateDepartmentComplianceDocument({ ...input, requirementKey: keyOf(editing) })
                message.success('Document updated.')
            }
            setEditing(null)
            onChanged()
        } catch (error: any) {
            console.error(error)
            message.error(error?.message || 'The document could not be saved.')
        } finally {
            setSaving(false)
        }
    }

    const remove = async (item: Requirement) => {
        setRemoving(item.id)
        try {
            await removeDepartmentComplianceDocument({ programId, requirementKey: keyOf(item) })
            message.success(`${item.title} removed.`)
            onChanged()
        } catch (error: any) {
            console.error(error)
            message.error(error?.message || 'The document could not be removed.')
        } finally {
            setRemoving(null)
        }
    }

    const duplicateOwner = duplicate
        ? duplicate.access === 'manage'
            ? 'your department'
            : duplicate.ownerDepartmentId
                ? departmentNameOf(duplicate.ownerDepartmentId)
                : duplicate.type === 'agreement' ? 'ROM' : 'M&E'
        : ''

    return (
        <Drawer
            open={open}
            onClose={onClose}
            width={Math.min(520, typeof window !== 'undefined' ? window.innerWidth : 520)}
            title={<Space><FileAddOutlined />Department documents</Space>}
            extra={
                <Button type='primary' icon={<FileAddOutlined />} onClick={() => openEditor('new')}>
                    Add document
                </Button>
            }
        >
            <Paragraph type='secondary'>
                Documents {departmentName} needs from every SME in {programName}, on top of the programme's list.
                They count towards each SME's compliance, and your department verifies them. The project admin
                can see, reassign or remove them.
            </Paragraph>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {ours.length ? ours.map(item => (
                    <div
                        key={item.id}
                        style={{
                            border: '1px solid var(--app-border, rgba(128,128,128,.25))',
                            borderRadius: 12,
                            padding: '12px 14px'
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <Text strong>{item.title}</Text>
                                {item.description && (
                                    <div><Text type='secondary' style={{ fontSize: 12 }}>{item.description}</Text></div>
                                )}
                                <div style={{ marginTop: 8 }}>
                                    <Tag style={{ margin: 0 }}>
                                        {item.hasExpiry && item.expiryMonths ? `Expires every ${item.expiryMonths} mo` : 'No expiry'}
                                    </Tag>
                                    {item.access !== 'manage' && (
                                        <Tag color='orange' style={{ marginLeft: 6 }}>
                                            Reassigned to {item.ownerDepartmentId ? departmentNameOf(item.ownerDepartmentId) : 'M&E'}
                                        </Tag>
                                    )}
                                </div>
                            </div>
                            <Space size={4}>
                                <Button shape='circle' icon={<EditOutlined />} aria-label={`Edit ${item.title}`} onClick={() => openEditor(item)} />
                                <Popconfirm
                                    title='Remove this document?'
                                    description='SMEs will no longer be asked for it. Files already uploaded are kept but stop counting.'
                                    okText='Remove'
                                    okButtonProps={{ danger: true }}
                                    onConfirm={() => remove(item)}
                                >
                                    <Button
                                        shape='circle'
                                        danger
                                        icon={<DeleteOutlined />}
                                        loading={removing === item.id}
                                        aria-label={`Remove ${item.title}`}
                                    />
                                </Popconfirm>
                            </Space>
                        </div>
                    </div>
                )) : (
                    <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description={`${departmentName} hasn't added any documents to ${programName}`}
                    />
                )}
            </div>

            <Modal
                centered
                open={editing !== null}
                title={editing === 'new' ? 'Add a department document' : 'Edit document'}
                okText={editing === 'new' ? 'Add for every SME' : 'Save'}
                okButtonProps={{ disabled: !!duplicate }}
                confirmLoading={saving}
                onOk={() => { void save() }}
                onCancel={() => setEditing(null)}
                destroyOnClose
            >
                <Form form={form} layout='vertical' requiredMark={false} preserve={false}>
                    <Form.Item
                        name='title'
                        label='Document name'
                        rules={[{ required: true, min: 3, message: 'Give the document a name.' }]}
                    >
                        <Input maxLength={120} placeholder='e.g. Proof of business address' />
                    </Form.Item>
                    {duplicate && (
                        <Alert
                            type='warning'
                            showIcon
                            style={{ marginBottom: 16 }}
                            message={`"${duplicate.title}" is already on this programme's list`}
                            description={duplicateOwner === 'your department'
                                ? 'Your department already manages it.'
                                : `${duplicateOwner} manages it. Close this and use "Request access" on the document to see its files, so SMEs don't upload it twice.`}
                        />
                    )}
                    <Form.Item
                        name='description'
                        label='What SMEs should provide'
                        extra='Shown to the SME under the document name.'
                    >
                        <Input.TextArea rows={3} maxLength={500} showCount />
                    </Form.Item>
                    <Form.Item name='hasExpiry' valuePropName='checked'>
                        <Checkbox>It expires</Checkbox>
                    </Form.Item>
                    {hasExpiry && (
                        <Form.Item
                            name='expiryMonths'
                            label='Valid for (months, from the issue date)'
                            rules={[{ required: true, message: 'Set the months, e.g. 3, 6 or 12.' }]}
                        >
                            <InputNumber min={1} max={120} precision={0} style={{ width: '100%' }} />
                        </Form.Item>
                    )}
                    {editing === 'new' && (
                        <Alert
                            type='info'
                            showIcon
                            message={`Every SME in ${programName} will need to provide this, and it counts towards their compliance.`}
                        />
                    )}
                </Form>
            </Modal>
        </Drawer>
    )
}
