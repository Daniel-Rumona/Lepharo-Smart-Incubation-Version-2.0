import React, { useEffect, useState } from 'react'
import { Alert, Button, Card, Modal, Space, Switch, Typography, message } from 'antd'
import { LockOutlined } from '@ant-design/icons'
import { httpsCallable } from 'firebase/functions'
import dayjs from 'dayjs'
import { functions } from '@/firebase'

const { Text, Paragraph } = Typography

type RunResult = { scanned: number; withLinks: number; revoked: number; failed: number; capped: boolean; at?: string | null; by?: string }
type Status = { autoRevoke: boolean; lastCheck: RunResult | null; lastRun: RunResult | null }

const loadStatus = httpsCallable<Record<string, never>, Status>(functions, 'complianceFileLinksStatus')
const revoke = httpsCallable<{ dryRun: boolean; autoRevoke?: boolean }, RunResult & { dryRun: boolean }>(
    functions,
    'revokeComplianceFileLinks'
)

/**
 * Compliance uploads still carry a permanent "anyone with the link" download
 * token. Once the app opens them through the checked, logged server function,
 * the system admin removes those tokens here, and can keep doing it hourly
 * for new uploads.
 */
export const ComplianceLinksCard: React.FC = () => {
    const [status, setStatus] = useState<Status | null>(null)
    const [busy, setBusy] = useState<'check' | 'revoke' | 'auto' | null>(null)

    const refresh = () => loadStatus({}).then(result => setStatus(result.data)).catch(error => {
        console.warn('Could not load compliance link status', error)
    })

    useEffect(() => {
        void refresh()
    }, [])

    const check = async () => {
        setBusy('check')
        try {
            const { data } = await revoke({ dryRun: true })
            message.info(`${data.withLinks} of ${data.scanned} compliance files still have a public link.`)
            await refresh()
        } catch (error: any) {
            message.error(error?.message || 'Could not check the files.')
        } finally {
            setBusy(null)
        }
    }

    const revokeNow = () => Modal.confirm({
        centered: true,
        title: 'Remove the public links from every compliance file?',
        content: (
            <>
                <Paragraph>
                    Every stored link to an SME's compliance upload stops working, including links in old emails and
                    anything bookmarked. Staff and SMEs then open files only through the app, which checks access and
                    logs each open.
                </Paragraph>
                <Paragraph type='secondary' style={{ marginBottom: 0 }}>
                    Do this only after the latest app, server functions and AI backend are deployed. A file can get a
                    new link again from this Storage page.
                </Paragraph>
            </>
        ),
        okText: 'Remove links',
        okButtonProps: { danger: true },
        onOk: async () => {
            setBusy('revoke')
            try {
                const { data } = await revoke({ dryRun: false })
                message.success(`Removed links from ${data.revoked} file(s)${data.failed ? `; ${data.failed} failed` : ''}.`)
                await refresh()
            } catch (error: any) {
                message.error(error?.message || 'Could not remove the links.')
            } finally {
                setBusy(null)
            }
        }
    })

    const setAuto = async (autoRevoke: boolean) => {
        setBusy('auto')
        try {
            // A dry run that also saves the setting.
            await revoke({ dryRun: true, autoRevoke })
            message.success(autoRevoke ? 'New uploads lose their public link within the hour.' : 'Hourly removal is off.')
            await refresh()
        } catch (error: any) {
            message.error(error?.message || 'Could not change the setting.')
        } finally {
            setBusy(null)
        }
    }

    const last = status?.lastRun || status?.lastCheck

    return (
        <Card
            size='small'
            style={{ marginBottom: 16 }}
            title={<Space><LockOutlined />Compliance file links</Space>}
        >
            <Paragraph type='secondary'>
                SME compliance uploads were saved with a permanent link that opens the file for anyone who has it. The app
                now opens them through a checked, logged link that expires in minutes. Remove the old links to close that
                gap.
            </Paragraph>
            {last && (
                <Alert
                    type={status?.lastRun ? 'success' : 'info'}
                    showIcon
                    style={{ marginBottom: 12 }}
                    message={status?.lastRun
                        ? `Links removed from ${status.lastRun.revoked} file(s)${status.lastRun.at ? ` on ${dayjs(status.lastRun.at).format('D MMM YYYY HH:mm')}` : ''}`
                        : `${last.withLinks} of ${last.scanned} files still have a public link`}
                    description={last.by ? `By ${last.by}${last.capped ? '. Only the first 20,000 files were checked.' : ''}` : undefined}
                />
            )}
            <Space wrap>
                <Button onClick={check} loading={busy === 'check'}>Count files with links</Button>
                <Button danger onClick={revokeNow} loading={busy === 'revoke'}>Remove links now</Button>
                <Space size={8}>
                    <Switch
                        checked={status?.autoRevoke === true}
                        loading={busy === 'auto'}
                        onChange={setAuto}
                    />
                    <Text>Remove links from new uploads hourly</Text>
                </Space>
            </Space>
        </Card>
    )
}
