import React from 'react'
import { Button, Drawer, Empty, Space, Tag, Typography } from 'antd'
import { FlagOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { asDate, type ComplianceFlag } from '@/services/complianceAccessApi'

const { Text, Paragraph } = Typography

/**
 * Open concerns about SME documents. "To handle" are flags on documents this
 * department manages; "Raised by your department" are ones it sent to others.
 */
export const ComplianceFlagsDrawer: React.FC<{
    open: boolean
    onClose: () => void
    toHandle: ComplianceFlag[]
    raisedByMe: ComplianceFlag[]
    onOpenSme: (participantId: string) => void
    onCloseFlag: (flag: ComplianceFlag) => void
}> = ({ open, onClose, toHandle, raisedByMe, onOpenSme, onCloseFlag }) => {
    const card = (flag: ComplianceFlag, canClose: boolean) => {
        const raisedAt = asDate(flag.createdAt)
        return (
            <div
                key={flag.id}
                style={{
                    border: '1px solid var(--app-border, rgba(128,128,128,.25))',
                    borderRadius: 12,
                    padding: '12px 14px',
                    background: 'var(--app-surface, transparent)'
                }}
            >
                <Space size={6} wrap style={{ marginBottom: 6 }}>
                    <Text strong>{flag.participantName || 'SME'}</Text>
                    <Tag style={{ margin: 0 }}>{flag.documentTitle}</Tag>
                    {flag.programName && <Text type='secondary'>{flag.programName}</Text>}
                </Space>
                <Paragraph style={{ marginBottom: 6 }}>{flag.note}</Paragraph>
                <Text type='secondary' style={{ fontSize: 12 }}>
                    {canClose
                        ? `From ${flag.departmentName || 'another department'} · ${flag.raisedByName || ''}`
                        : `Sent to ${flag.ownerDepartmentName || 'the managing department'}`}
                    {raisedAt ? ` · ${dayjs(raisedAt).format('D MMM YYYY, HH:mm')}` : ''}
                </Text>
                <Space style={{ display: 'flex', marginTop: 10 }}>
                    <Button size='small' onClick={() => onOpenSme(flag.participantId)}>Open SME</Button>
                    {canClose && (
                        <Button size='small' type='primary' onClick={() => onCloseFlag(flag)}>Close flag</Button>
                    )}
                </Space>
            </div>
        )
    }

    return (
        <Drawer
            open={open}
            onClose={onClose}
            width={460}
            title={<Space><FlagOutlined />Flags</Space>}
        >
            <Text strong>To handle</Text>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, margin: '10px 0 24px' }}>
                {toHandle.length
                    ? toHandle.map(flag => card(flag, true))
                    : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description='No open flags on documents you manage' />}
            </div>

            {raisedByMe.length > 0 && (
                <>
                    <Text strong>Raised by your department</Text>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
                        {raisedByMe.map(flag => card(flag, false))}
                    </div>
                </>
            )}
        </Drawer>
    )
}
