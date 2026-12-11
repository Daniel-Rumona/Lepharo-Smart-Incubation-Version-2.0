import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Drawer, Empty, Input, Modal, Segmented, Select, Space, Spin, Table, Tag, Typography, message } from 'antd'
import { SafetyCertificateOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import {
    asDate,
    decideComplianceDocumentAccess,
    loadAccessLog,
    loadAccessRequests,
    type ComplianceAccessLogEntry,
    type ComplianceAccessRequest
} from '@/services/complianceAccessApi'

const { Text, Paragraph } = Typography

const when = (value: any) => {
    const date = asDate(value)
    return date ? dayjs(date).format('D MMM YYYY, HH:mm') : ''
}

/**
 * For the project admin: departments' requests to view programme documents
 * (approving adds the department to the document's "Can view"), and the log
 * of who opened or downloaded which SME's file.
 */
export const DocumentAccessDrawer: React.FC<{
    open: boolean
    onClose: () => void
    /** Called after an approval, which changes a programme's requirements. */
    onChanged?: () => void
}> = ({ open, onClose, onChanged }) => {
    const [tab, setTab] = useState<'requests' | 'log'>('requests')
    const [requests, setRequests] = useState<ComplianceAccessRequest[]>([])
    const [log, setLog] = useState<ComplianceAccessLogEntry[]>([])
    const [loading, setLoading] = useState(false)
    const [deciding, setDeciding] = useState<string | null>(null)
    const [programFilter, setProgramFilter] = useState<string>()

    const reload = useCallback(async () => {
        setLoading(true)
        try {
            const [nextRequests, nextLog] = await Promise.all([
                loadAccessRequests(),
                loadAccessLog().catch(error => {
                    console.warn('Could not load the access log', error)
                    return [] as ComplianceAccessLogEntry[]
                })
            ])
            setRequests(nextRequests)
            setLog(nextLog)
        } catch (error) {
            console.error(error)
            message.error('Could not load document access.')
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        if (open) void reload()
    }, [open, reload])

    const decide = (item: ComplianceAccessRequest, approve: boolean) => {
        let note = ''
        Modal.confirm({
            centered: true,
            title: approve
                ? `Let ${item.departmentName} view ${item.documentTitle}?`
                : `Decline ${item.departmentName}'s request?`,
            content: (
                <>
                    <Paragraph type='secondary'>
                        {approve
                            ? `${item.departmentName} will be able to open ${item.documentTitle} for every SME in ${item.programName}. It can't change the status.`
                            : `${item.departmentName} keeps seeing the status only.`}
                    </Paragraph>
                    <Input.TextArea
                        rows={3}
                        placeholder='Note for the requester (optional)'
                        onChange={event => { note = event.target.value }}
                    />
                </>
            ),
            okText: approve ? 'Approve' : 'Decline',
            okButtonProps: { danger: !approve },
            onOk: async () => {
                setDeciding(item.id)
                try {
                    await decideComplianceDocumentAccess({ requestId: item.id, approve, note })
                    message.success(approve ? 'Access given.' : 'Request declined.')
                    if (approve) onChanged?.()
                    await reload()
                } catch (error: any) {
                    console.error(error)
                    message.error(error?.message || 'Could not save the decision.')
                } finally {
                    setDeciding(null)
                }
            }
        })
    }

    const pending = requests.filter(item => item.status === 'pending')
    const decided = requests.filter(item => item.status !== 'pending').slice(0, 30)

    const programOptions = useMemo(() => {
        const names = new Map<string, string>()
        log.forEach(entry => {
            if (entry.programId) names.set(entry.programId, names.get(entry.programId) || entry.programId)
        })
        requests.forEach(item => names.set(item.programId, item.programName || item.programId))
        return Array.from(names, ([value, label]) => ({ value, label }))
    }, [log, requests])

    const visibleLog = programFilter ? log.filter(entry => entry.programId === programFilter) : log

    const requestCard = (item: ComplianceAccessRequest) => (
        <div
            key={item.id}
            style={{
                border: '1px solid var(--app-border, rgba(128,128,128,.25))',
                borderRadius: 12,
                padding: '12px 14px'
            }}
        >
            <Space size={6} wrap style={{ marginBottom: 6 }}>
                <Text strong>{item.departmentName}</Text>
                <Text type='secondary'>wants to view</Text>
                <Tag style={{ margin: 0 }}>{item.documentTitle}</Tag>
            </Space>
            <div><Text type='secondary'>{item.programName}</Text></div>
            <Paragraph style={{ margin: '6px 0' }}>"{item.reason}"</Paragraph>
            <Text type='secondary' style={{ fontSize: 12 }}>
                {item.requestedByName} · {when(item.createdAt)}
                {item.ownerDepartmentName ? ` · managed by ${item.ownerDepartmentName}` : ' · no owner yet (M&E)'}
            </Text>
            {item.status === 'pending' ? (
                <Space style={{ display: 'flex', marginTop: 10 }}>
                    <Button size='small' type='primary' loading={deciding === item.id} onClick={() => decide(item, true)}>
                        Approve
                    </Button>
                    <Button size='small' danger disabled={deciding === item.id} onClick={() => decide(item, false)}>
                        Decline
                    </Button>
                </Space>
            ) : (
                <div style={{ marginTop: 8 }}>
                    <Tag color={item.status === 'approved' ? 'green' : 'default'} style={{ margin: 0 }}>
                        {item.status === 'approved' ? 'Approved' : 'Declined'}
                    </Tag>
                    <Text type='secondary' style={{ fontSize: 12, marginLeft: 8 }}>
                        {item.decidedByName} · {when(item.decidedAt)}
                        {item.decisionNote ? ` · "${item.decisionNote}"` : ''}
                    </Text>
                </div>
            )}
        </div>
    )

    return (
        <Drawer
            open={open}
            onClose={onClose}
            width={Math.min(720, typeof window !== 'undefined' ? window.innerWidth : 720)}
            title={<Space><SafetyCertificateOutlined />Document access</Space>}
        >
            <Segmented
                block
                value={tab}
                onChange={value => setTab(value as 'requests' | 'log')}
                options={[
                    { value: 'requests', label: `Requests${pending.length ? ` (${pending.length})` : ''}` },
                    { value: 'log', label: 'Access log' }
                ]}
                style={{ marginBottom: 16 }}
            />

            <Spin spinning={loading}>
                {tab === 'requests' ? (
                    <>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            {pending.length
                                ? pending.map(requestCard)
                                : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description='No requests waiting' />}
                        </div>
                        {decided.length > 0 && (
                            <>
                                <Text strong style={{ display: 'block', margin: '24px 0 10px' }}>Recently decided</Text>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                    {decided.map(requestCard)}
                                </div>
                            </>
                        )}
                    </>
                ) : (
                    <>
                        <Paragraph type='secondary'>
                            Each time staff open or download an SME's compliance file. Newest 300.
                        </Paragraph>
                        <Select
                            allowClear
                            placeholder='All programmes'
                            value={programFilter}
                            onChange={setProgramFilter}
                            options={programOptions}
                            style={{ width: '100%', marginBottom: 12 }}
                        />
                        <Table<ComplianceAccessLogEntry>
                            size='small'
                            rowKey='id'
                            dataSource={visibleLog}
                            pagination={{ pageSize: 20, hideOnSinglePage: true }}
                            scroll={{ x: 640 }}
                            columns={[
                                { title: 'When', key: 'at', width: 140, render: (_, entry) => when(entry.at) },
                                {
                                    title: 'Who',
                                    key: 'who',
                                    render: (_, entry) => (
                                        <>
                                            <div>{entry.userName}</div>
                                            <Text type='secondary' style={{ fontSize: 12 }}>{entry.departmentName}</Text>
                                        </>
                                    )
                                },
                                { title: 'SME', dataIndex: 'participantName', key: 'sme' },
                                { title: 'Document', dataIndex: 'documentTitle', key: 'doc' },
                                {
                                    title: '',
                                    key: 'action',
                                    width: 90,
                                    render: (_, entry) => <Tag style={{ margin: 0 }}>{entry.action === 'download' ? 'Download' : 'Viewed'}</Tag>
                                }
                            ]}
                        />
                    </>
                )}
            </Spin>
        </Drawer>
    )
}
