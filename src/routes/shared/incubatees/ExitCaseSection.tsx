import React, { useEffect, useState } from 'react'
import { Alert, Button, Checkbox, Collapse, Descriptions, Form, Input, InputNumber, List, Modal, Radio, Space, Steps, Tag, Typography, Upload, message } from 'antd'
import { FilePdfOutlined, FileDoneOutlined, LogoutOutlined, PaperClipOutlined, SendOutlined, UploadOutlined } from '@ant-design/icons'
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore'
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage'
import { httpsCallable } from 'firebase/functions'
import { auth, db, functions, storage } from '@/firebase'
import { DEFAULT_NOTICE_DAYS, EXIT_GROUNDS, EXIT_STATUS_LABELS, QMS_112F, QMS_160F, isOpenExit } from '@/lib/smeExit'
import type { SmeRow } from './participantsData'

/**
 * The SME's exit case (functions/src/smeExit.ts): start a voluntary (LEP QMS
 * 112 F) or automatic (LEP QMS 160 F) exit, send the questionnaire or a final
 * notice, attach the signed form or proof, sign, and cancel.
 */

type ExitCase = {
    id: string
    type: 'voluntary' | 'non_responsive'
    status: keyof typeof EXIT_STATUS_LABELS
    grounds?: string | null
    companyName?: string
    representative?: string | null
    smmeNo?: string | null
    region?: string | null
    participantId?: string | null
    sentFormId?: string
    responseSource?: string
    uploads?: Array<{ path: string; name: string; kind: string; uploadedByName?: string; at?: string }>
    sends?: Array<{ kind: string; at: string; byName?: string; email: string; whatsapp: string; inApp: string }>
    signatures?: { coordinator?: { name: string; region?: string | null; at: string } | null; rom?: { name: string; region?: string | null; at: string } | null }
    declaration?: { companyName?: string; directorName?: string; region?: string; incubationRef?: string; grounds?: string }
    finalNotice?: { deadline?: any; days?: number } | null
    history?: Array<{ at: string; byName?: string; action: string; note?: string }>
    createdAt?: any
    exitedAt?: any
    cancelReason?: string
    formPdf?: { path: string; name: string; generatedAt: string } | null
}

const toDate = (value: any) => (value?.toDate ? value.toDate() : value ? new Date(value) : null)
const when = (value: any) => toDate(value)?.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' }) || ''
const errorText = (error: any, fallback: string) => String(error?.message || fallback).replace(/^FirebaseError:\s*/, '')
const groundsLabel = (value?: string | null) => EXIT_GROUNDS.find(g => g.value === value)?.label || ''
const call = (name: string, data: Record<string, unknown>) => httpsCallable(functions, name)(data)

type Props = {
    row: SmeRow
    viewerIsRom: boolean
    viewerIsAdmin: boolean
    viewerIsCoordinator: boolean
    onChanged: () => Promise<void> | void
}

export const ExitCaseSection: React.FC<Props> = ({ row, viewerIsRom, viewerIsAdmin, viewerIsCoordinator, onChanged }) => {
    const [cases, setCases] = useState<ExitCase[]>([])
    const [startType, setStartType] = useState<null | 'voluntary' | 'non_responsive'>(null)
    const [busy, setBusy] = useState(false)
    const [startForm] = Form.useForm()

    useEffect(() => onSnapshot(
        query(collection(db, 'smeExits'), where('applicationId', '==', row.appId)),
        snap => setCases(snap.docs
            .map(d => ({ id: d.id, ...(d.data() as any) }) as ExitCase)
            .sort((a, b) => (toDate(b.createdAt)?.getTime() || 0) - (toDate(a.createdAt)?.getTime() || 0))),
        () => setCases([])
    ), [row.appId])

    const current = cases.find(c => isOpenExit(c.status) || c.status === 'exited')
    const past = cases.filter(c => c !== current)
    const canStartVoluntary = viewerIsRom || viewerIsAdmin
    const canStartAutomatic = viewerIsRom || viewerIsAdmin || viewerIsCoordinator

    const start = async () => {
        const values = await startForm.validateFields().catch(() => null)
        if (!values || !startType) return
        setBusy(true)
        try {
            await call('startSmeExit', { applicationId: row.appId, type: startType, grounds: values.grounds, note: values.note })
            message.success(startType === 'voluntary' ? 'Exit started and the questionnaire sent.' : 'Automatic exit started.')
            setStartType(null)
            await onChanged()
        } catch (error: any) {
            message.error(errorText(error, 'Unable to start the exit.'))
        } finally { setBusy(false) }
    }

    return (
        <div className='ptx-exit' style={{ marginTop: 20 }}>
            <Typography.Title level={5}>Exit</Typography.Title>
            {current ? (
                <ExitCaseCard exitCase={current} row={row} viewerIsRom={viewerIsRom} viewerIsAdmin={viewerIsAdmin} viewerIsCoordinator={viewerIsCoordinator} onChanged={onChanged} />
            ) : row.incubationStatus === 'Exited' ? (
                <Typography.Paragraph type='secondary'>This SME is marked as exited (recorded before exit cases).</Typography.Paragraph>
            ) : (
                <>
                    <Typography.Paragraph type='secondary'>
                        A voluntary exit sends the SME the {QMS_112F.title} ({QMS_112F.code}) by email, WhatsApp and in the app.
                        An automatic exit is the {QMS_160F.code} declaration, signed by the Centre Co-ordinator and the R&amp;O representative.
                    </Typography.Paragraph>
                    <Space wrap>
                        {canStartVoluntary && <Button icon={<LogoutOutlined />} onClick={() => { startForm.resetFields(); setStartType('voluntary') }}>Start voluntary exit (112 F)</Button>}
                        {canStartAutomatic && <Button danger icon={<LogoutOutlined />} onClick={() => { startForm.resetFields(); setStartType('non_responsive') }}>Start automatic exit (160 F)</Button>}
                        {!canStartVoluntary && !canStartAutomatic && <Typography.Text type='secondary'>ROM starts exits.</Typography.Text>}
                    </Space>
                </>
            )}

            {past.length > 0 && (
                <Collapse ghost style={{ marginTop: 12 }} items={[{
                    key: 'past',
                    label: `Earlier exit cases (${past.length})`,
                    children: <List size='small' dataSource={past} renderItem={c => (
                        <List.Item>
                            <Space wrap>
                                <Tag>{c.type === 'voluntary' ? QMS_112F.code : QMS_160F.code}</Tag>
                                <Tag color={c.status === 'cancelled' ? 'default' : 'blue'}>{EXIT_STATUS_LABELS[c.status]}</Tag>
                                <Typography.Text type='secondary'>Started {when(c.createdAt)}{c.cancelReason ? ` · ${c.cancelReason}` : ''}</Typography.Text>
                            </Space>
                        </List.Item>
                    )} />
                }]} />
            )}

            <Modal
                title={startType === 'voluntary' ? `Voluntary exit: ${row.companyName}` : `Automatic exit: ${row.companyName}`}
                open={!!startType}
                onCancel={() => { if (!busy) setStartType(null) }}
                onOk={() => void start()}
                okText={startType === 'voluntary' ? 'Start and send questionnaire' : 'Start'}
                confirmLoading={busy}
                maskClosable={!busy}
            >
                <Typography.Paragraph>
                    {startType === 'voluntary'
                        ? 'The SME gets the exit questionnaire by email, WhatsApp (if they agreed to WhatsApp) and in the app. They answer it online or upload the signed form; you can also upload a signed copy you receive. ROM then signs off and the SME is marked as exited. Nothing is deleted.'
                        : 'The Centre Co-ordinator completes the declaration with proof attached, and the R&O representative counter-signs. You can send the SME a final notice first. The SME is then marked as exited. Nothing is deleted.'}
                </Typography.Paragraph>
                <Form form={startForm} layout='vertical'>
                    {startType === 'non_responsive' && (
                        <Form.Item name='grounds' label='This form declares automatic exit on account of' rules={[{ required: true, message: 'Tick the grounds.' }]}>
                            <Radio.Group options={EXIT_GROUNDS.map(g => ({ value: g.value, label: g.label }))} style={{ display: 'flex', flexDirection: 'column', gap: 6 }} />
                        </Form.Item>
                    )}
                    <Form.Item name='note' label='Note (staff only)' rules={[{ max: 1000 }]}>
                        <Input.TextArea rows={2} maxLength={1000} />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    )
}

const ExitCaseCard: React.FC<Props & { exitCase: ExitCase }> = ({ exitCase, row, viewerIsRom, viewerIsAdmin, viewerIsCoordinator, onChanged }) => {
    const [busy, setBusy] = useState(false)
    const [signRole, setSignRole] = useState<null | 'coordinator' | 'rom'>(null)
    const [noticeOpen, setNoticeOpen] = useState(false)
    const [cancelOpen, setCancelOpen] = useState(false)
    const [answers, setAnswers] = useState<null | { fields: any[]; answers: Record<string, any>; completed: boolean }>(null)
    const [signForm] = Form.useForm()
    const [noticeForm] = Form.useForm()
    const [cancelForm] = Form.useForm()

    const open = isOpenExit(exitCase.status)
    const voluntary = exitCase.type === 'voluntary'
    const canRom = viewerIsRom || viewerIsAdmin
    const canCoordinate = viewerIsCoordinator || viewerIsAdmin
    const canAttach = canRom || viewerIsCoordinator

    useEffect(() => {
        if (!voluntary || !exitCase.sentFormId || !exitCase.participantId) { setAnswers(null); return }
        return onSnapshot(doc(db, 'sentForms', exitCase.sentFormId, 'responses', exitCase.participantId), snap => {
            const data = snap.data() as any
            setAnswers(data ? { fields: data.fields || [], answers: data.answers || {}, completed: data.completed === true } : null)
        }, () => setAnswers(null))
    }, [voluntary, exitCase.sentFormId, exitCase.participantId])

    const run = async (name: string, data: Record<string, unknown>, success: string) => {
        setBusy(true)
        try {
            await call(name, { caseId: exitCase.id, ...data })
            message.success(success)
            await onChanged()
            return true
        } catch (error: any) {
            message.error(errorText(error, 'That did not work.'))
            return false
        } finally { setBusy(false) }
    }

    const upload = async (file: File, kind: 'signed_form' | 'proof') => {
        setBusy(true)
        try {
            const path = `smeExits/${exitCase.id}/${Date.now()}-${file.name.replace(/[^\w.\- ]+/g, '_')}`
            await uploadBytes(storageRef(storage, path), file, { customMetadata: { uploadedBy: auth.currentUser?.uid || '' } })
            await call('recordSmeExitUpload', { caseId: exitCase.id, path, name: file.name, kind })
            message.success(kind === 'proof' ? 'Proof attached.' : 'Signed form uploaded.')
            await onChanged()
        } catch (error: any) {
            message.error(errorText(error, 'Upload failed.'))
        } finally { setBusy(false) }
        return false
    }

    /** The filed PDF once exited; before that a DRAFT built on request (functions getSmeExitPdf). */
    const openPdf = async () => {
        setBusy(true)
        try {
            const { data } = await call('getSmeExitPdf', {}) as { data: { path?: string; name: string; pdfBase64?: string; final: boolean } }
            if (data.path) {
                window.open(await getDownloadURL(storageRef(storage, data.path)), '_blank', 'noopener')
            } else if (data.pdfBase64) {
                const bytes = Uint8Array.from(atob(data.pdfBase64), ch => ch.charCodeAt(0))
                const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
                const link = document.createElement('a')
                link.href = url
                link.download = data.name
                link.click()
                setTimeout(() => URL.revokeObjectURL(url), 10_000)
            }
            if (!data.final) message.info('This is a draft: the form is filed when it is signed off.')
        } catch (error: any) {
            message.error(errorText(error, 'Unable to produce the PDF.'))
        } finally { setBusy(false) }
    }

    const openFile = async (path: string) => {
        try { window.open(await getDownloadURL(storageRef(storage, path)), '_blank', 'noopener') }
        catch { message.error('Unable to open the file.') }
    }

    const submitSign = async () => {
        const values = await signForm.validateFields().catch(() => null)
        if (!values || !signRole) return
        const ok = await run('signSmeExit', {
            role: signRole,
            confirm: values.confirm === true,
            region: values.region,
            note: values.note,
            declaration: signRole === 'coordinator' ? {
                companyName: values.companyName, directorName: values.directorName, region: values.declarationRegion,
                incubationRef: values.incubationRef, grounds: values.grounds
            } : undefined
        }, signRole === 'rom' ? 'Signed. The SME is marked as exited.' : 'Signed. It now needs the R&O representative.')
        if (ok) setSignRole(null)
    }

    const steps = voluntary
        ? [
            { title: 'Questionnaire sent' },
            { title: 'SME responded', description: exitCase.responseSource === 'upload' ? 'Signed form uploaded' : exitCase.responseSource === 'in_app' ? 'Answered in the app' : undefined },
            { title: 'ROM sign-off' },
            { title: 'Exited', description: exitCase.exitedAt ? when(exitCase.exitedAt) : undefined }
        ]
        : [
            { title: 'Proof attached' },
            { title: 'Centre Co-ordinator', description: exitCase.signatures?.coordinator ? `${exitCase.signatures.coordinator.name}, ${when(exitCase.signatures.coordinator.at)}` : undefined },
            { title: 'R&O representative', description: exitCase.signatures?.rom ? `${exitCase.signatures.rom.name}, ${when(exitCase.signatures.rom.at)}` : undefined },
            { title: 'Exited', description: exitCase.exitedAt ? when(exitCase.exitedAt) : undefined }
        ]
    const hasProof = (exitCase.uploads || []).some(u => u.kind === 'proof')
    const stepIndex = exitCase.status === 'exited' ? 3
        : voluntary ? (exitCase.status === 'response_received' ? 2 : 1)
            : exitCase.status === 'awaiting_rom' ? 2 : hasProof ? 1 : 0
    const deadline = toDate(exitCase.finalNotice?.deadline)

    return (
        <div className='ptx-exit-case'>
            <Space wrap style={{ marginBottom: 8 }}>
                <Tag color='blue'>{voluntary ? `${QMS_112F.code} · voluntary` : `${QMS_160F.code} · automatic`}</Tag>
                <Tag color={exitCase.status === 'exited' ? 'red' : 'gold'}>{EXIT_STATUS_LABELS[exitCase.status]}</Tag>
                {!voluntary && exitCase.grounds && <Typography.Text>{groundsLabel(exitCase.grounds)}</Typography.Text>}
            </Space>
            <Steps size='small' current={stepIndex} items={steps} style={{ marginBottom: 12 }} />
            {deadline && open && (
                <Alert style={{ marginBottom: 12 }} type={deadline.getTime() > Date.now() ? 'info' : 'warning'} showIcon
                    message={deadline.getTime() > Date.now() ? `Final notice sent. The SME has until ${when(deadline)} to respond.` : `The final notice expired on ${when(deadline)}.`} />
            )}

            {voluntary && answers && (
                <Collapse style={{ marginBottom: 12 }} items={[{
                    key: 'answers',
                    label: answers.completed ? 'Questionnaire answers' : 'Questionnaire (not submitted yet)',
                    children: answers.completed ? (
                        <Descriptions size='small' column={1} bordered items={answers.fields.filter(f => f.type !== 'heading').map(f => {
                            const value = answers.answers[f.id]
                            return {
                                key: f.id, label: f.label,
                                children: f.type === 'file' && value
                                    ? <a href={String(value)} target='_blank' rel='noreferrer'>Open the signed copy</a>
                                    : Array.isArray(value) ? value.join(', ') : String(value ?? '—')
                            }
                        })} />
                    ) : <Typography.Text type='secondary'>The SME has not submitted it.</Typography.Text>
                }]} />
            )}

            {!voluntary && exitCase.declaration && (
                <Descriptions size='small' column={1} bordered style={{ marginBottom: 12 }} items={[
                    { key: 'c', label: 'Company name', children: exitCase.declaration.companyName },
                    { key: 'd', label: 'Name of director', children: exitCase.declaration.directorName },
                    { key: 'r', label: 'Region of incubation', children: exitCase.declaration.region || '—' },
                    { key: 'i', label: 'Incubation ref number', children: exitCase.declaration.incubationRef || '—' },
                    { key: 'g', label: 'On account of', children: groundsLabel(exitCase.declaration.grounds) }
                ]} />
            )}

            {(exitCase.uploads || []).length > 0 && (
                <List size='small' style={{ marginBottom: 12 }} header={<b>Files</b>} dataSource={exitCase.uploads} renderItem={u => (
                    <List.Item>
                        <Button type='link' icon={<PaperClipOutlined />} onClick={() => void openFile(u.path)}>{u.name}</Button>
                        <Typography.Text type='secondary'>{u.kind === 'proof' ? 'Proof' : 'Signed form'} · {u.uploadedByName} · {when(u.at)}</Typography.Text>
                    </List.Item>
                )} />
            )}

            {open && (
                <Space wrap>
                    {voluntary && canRom && <Button icon={<SendOutlined />} loading={busy} onClick={() => void run('sendSmeExitMessage', {}, 'Questionnaire sent again.')}>Send again</Button>}
                    {!voluntary && (canRom || viewerIsCoordinator) && !exitCase.signatures?.rom && (
                        <Button icon={<SendOutlined />} onClick={() => { noticeForm.resetFields(); setNoticeOpen(true) }}>{exitCase.finalNotice ? 'Send final notice again' : 'Send final notice'}</Button>
                    )}
                    {canAttach && (
                        <Upload showUploadList={false} beforeUpload={file => upload(file, voluntary ? 'signed_form' : 'proof')} disabled={busy}>
                            <Button icon={<UploadOutlined />} loading={busy}>{voluntary ? 'Upload signed form' : 'Attach proof'}</Button>
                        </Upload>
                    )}
                    {!voluntary && canCoordinate && !exitCase.signatures?.coordinator && (
                        <Button type='primary' icon={<FileDoneOutlined />} disabled={!hasProof} onClick={() => {
                            signForm.resetFields()
                            signForm.setFieldsValue({ companyName: exitCase.companyName, directorName: exitCase.representative || '', declarationRegion: exitCase.region || '', incubationRef: exitCase.smmeNo || '', grounds: exitCase.grounds, region: exitCase.region || '' })
                            setSignRole('coordinator')
                        }}>Sign as Centre Co-ordinator</Button>
                    )}
                    {canRom && (voluntary ? exitCase.status === 'response_received' : exitCase.status === 'awaiting_rom') && (
                        <Button type='primary' danger icon={<FileDoneOutlined />} onClick={() => { signForm.resetFields(); setSignRole('rom') }}>
                            {voluntary ? 'Sign off and mark exited' : 'Sign as R&O representative and mark exited'}
                        </Button>
                    )}
                    {(canRom || viewerIsCoordinator) && <Button onClick={() => { cancelForm.resetFields(); setCancelOpen(true) }}>Cancel exit</Button>}
                </Space>
            )}

            {(canRom || viewerIsCoordinator) && (
                <div style={{ marginTop: 8 }}>
                    <Button icon={<FilePdfOutlined />} loading={busy} onClick={() => void openPdf()}>
                        {exitCase.status === 'exited'
                            ? `Signed ${voluntary ? QMS_112F.code : QMS_160F.code} (PDF)`
                            : `Draft ${voluntary ? QMS_112F.code : QMS_160F.code} (PDF)`}
                    </Button>
                    {exitCase.formPdf && <Typography.Text type='secondary' style={{ marginLeft: 8 }}>Filed {when(exitCase.formPdf.generatedAt)}</Typography.Text>}
                </div>
            )}

            {(exitCase.history || []).length > 0 && (
                <Collapse ghost style={{ marginTop: 8 }} items={[{
                    key: 'h', label: 'Case history',
                    children: <List size='small' dataSource={[...(exitCase.history || [])].reverse()} renderItem={h => (
                        <List.Item><Typography.Text>{when(h.at)} · {h.byName}: {h.action}{h.note ? ` (${h.note})` : ''}</Typography.Text></List.Item>
                    )} />
                }]} />
            )}

            <Modal
                title={signRole === 'coordinator' ? `${QMS_160F.code}: Centre Co-ordinator` : voluntary ? `${QMS_112F.code}: incubator sign-off` : `${QMS_160F.code}: R&O representative`}
                open={!!signRole}
                onCancel={() => { if (!busy) setSignRole(null) }}
                onOk={() => void submitSign()}
                okText='Sign'
                confirmLoading={busy}
                maskClosable={!busy}
            >
                <Form form={signForm} layout='vertical'>
                    {signRole === 'coordinator' && (
                        <>
                            <Form.Item name='grounds' label='This form serves to declare automatic exit of the SMME on account of' rules={[{ required: true }]}>
                                <Radio.Group options={EXIT_GROUNDS.map(g => ({ value: g.value, label: g.label }))} style={{ display: 'flex', flexDirection: 'column', gap: 6 }} />
                            </Form.Item>
                            <Form.Item name='companyName' label='Company name' rules={[{ required: true, whitespace: true }]}><Input maxLength={200} /></Form.Item>
                            <Form.Item name='directorName' label='Name of director' rules={[{ required: true, whitespace: true, message: 'Enter the director\'s name.' }]}><Input maxLength={200} /></Form.Item>
                            <Form.Item name='declarationRegion' label='Region of incubation'><Input maxLength={120} /></Form.Item>
                            <Form.Item name='incubationRef' label='Incubation ref number'><Input maxLength={80} /></Form.Item>
                        </>
                    )}
                    {signRole === 'rom' && voluntary && (
                        <Typography.Paragraph>Signing for the incubator completes the exit: the SME is marked as exited from today, with the questionnaire as the record. It is not deleted.</Typography.Paragraph>
                    )}
                    {signRole === 'rom' && !voluntary && exitCase.declaration && (
                        <Typography.Paragraph>
                            You are counter-signing the declaration for {exitCase.declaration.companyName} on account of: {groundsLabel(exitCase.declaration.grounds)}, signed by {exitCase.signatures?.coordinator?.name}. The SME will be marked as exited. It is not deleted.
                        </Typography.Paragraph>
                    )}
                    <Form.Item name='region' label='Your region'><Input maxLength={120} /></Form.Item>
                    <Form.Item name='note' label='Note'><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
                    <Form.Item name='confirm' valuePropName='checked' rules={[{ validator: (_, v) => v ? Promise.resolve() : Promise.reject(new Error('Confirm to sign.')) }]}>
                        <Checkbox>I confirm this declaration. My name and today's date are recorded as my signature.</Checkbox>
                    </Form.Item>
                </Form>
            </Modal>

            <Modal title='Send a final notice' open={noticeOpen} onCancel={() => { if (!busy) setNoticeOpen(false) }} confirmLoading={busy}
                onOk={async () => {
                    const values = await noticeForm.validateFields().catch(() => null)
                    if (!values) return
                    if (await run('sendSmeExitMessage', { days: values.days }, 'Final notice sent.')) setNoticeOpen(false)
                }} okText='Send'>
                <Typography.Paragraph>
                    The SME is told by email, WhatsApp (if they agreed to WhatsApp) and in the app that it will be exited unless it contacts the team in time. The R&amp;O representative can only sign after the deadline.
                </Typography.Paragraph>
                <Form form={noticeForm} layout='vertical' initialValues={{ days: DEFAULT_NOTICE_DAYS }}>
                    <Form.Item name='days' label='Days to respond' rules={[{ required: true }]}><InputNumber min={3} max={60} style={{ width: '100%' }} /></Form.Item>
                </Form>
            </Modal>

            <Modal title='Cancel this exit' open={cancelOpen} onCancel={() => { if (!busy) setCancelOpen(false) }} confirmLoading={busy}
                onOk={async () => {
                    const values = await cancelForm.validateFields().catch(() => null)
                    if (!values) return
                    if (await run('cancelSmeExit', { reason: values.reason }, 'Exit cancelled.')) setCancelOpen(false)
                }} okText='Cancel exit'>
                <Typography.Paragraph>The SME stays in the programme. Any freezes stay until they are lifted.</Typography.Paragraph>
                <Form form={cancelForm} layout='vertical'>
                    <Form.Item name='reason' label='Why?' rules={[{ required: true, whitespace: true, min: 3 }]}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
                </Form>
            </Modal>
        </div>
    )
}

export default ExitCaseSection
