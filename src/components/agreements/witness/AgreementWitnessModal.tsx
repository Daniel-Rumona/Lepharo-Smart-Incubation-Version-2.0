import React, { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Empty, Form, Input, Select, Space, Typography, message } from 'antd'
import { EditOutlined, MailOutlined, TeamOutlined } from '@ant-design/icons'
import ResponsiveSheet from '@/components/common/ResponsiveSheet'
import {
    listWitnessStaff,
    requestWitness,
    witnessErrorText,
    type WitnessMethod,
    type WitnessStaffOption
} from './witnessApi'
import type { WitnessSlot } from './witnessConfig'
import { WitnessSignaturePad, type WitnessSignaturePadHandle } from './WitnessSignaturePad'
import './witness.css'

type Props = {
    open: boolean
    applicationId: string
    agreementId: string
    /** Whose signature is being witnessed: the SME's or Lepharo's. */
    slot?: WitnessSlot
    /** The person who signed, for the witness's confirmation. */
    signerName?: string
    onClose: () => void
    /** Called once the witness has signed here, or a request has been sent. */
    onDone: (result: { status: 'signed' | 'pending'; witnessName: string }) => void
}

const optionsFor = (slot: WitnessSlot): Array<{ key: WitnessMethod; icon: React.ReactNode; title: string; hint: string }> => [
    {
        key: 'in_person',
        icon: <EditOutlined />,
        title: slot === 'incubator' ? 'The witness is with me' : 'My witness is with me',
        hint: 'They type their name and sign on this device now.'
    },
    {
        key: 'staff',
        icon: <TeamOutlined />,
        title: slot === 'incubator' ? 'A colleague at this centre' : 'A staff member at my centre',
        hint: 'We ask them in the app and by email. They sign from their own account.'
    },
    {
        key: 'link',
        icon: <MailOutlined />,
        title: 'Someone else, by email',
        hint: 'We email them a one-time link to review the agreement and sign.'
    }
]

/** The SME names the witness for their signature on an agreement. */
export function AgreementWitnessModal ({
    open,
    applicationId,
    agreementId,
    slot = 'incubatee',
    signerName,
    onClose,
    onDone
}: Props) {
    const [mode, setMode] = useState<WitnessMethod | null>(null)
    const [form] = Form.useForm()
    const padRef = useRef<WitnessSignaturePadHandle>(null)
    const [hasInk, setHasInk] = useState(false)
    const [confirmed, setConfirmed] = useState(false)
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState('')

    const [staff, setStaff] = useState<WitnessStaffOption[] | null>(null)
    const [centreName, setCentreName] = useState<string | null>(null)
    const [staffLoading, setStaffLoading] = useState(false)

    useEffect(() => {
        if (!open) return
        setMode(null)
        setHasInk(false)
        setConfirmed(false)
        setError('')
        form.resetFields()
    }, [open, form])

    useEffect(() => {
        if (!open || mode !== 'staff' || staff) return
        setStaffLoading(true)
        listWitnessStaff({ applicationId, agreementId, slot })
            .then(result => {
                setStaff(result.staff)
                setCentreName(result.centreName)
            })
            .catch(e => setError(witnessErrorText(e)))
            .finally(() => setStaffLoading(false))
    }, [open, mode, staff, applicationId, agreementId, slot])

    const submit = async () => {
        if (!mode) return
        setError('')
        const values = await form.validateFields().catch(() => null)
        if (!values) return

        let signatureDataUrl: string | undefined
        if (mode === 'in_person') {
            signatureDataUrl = padRef.current?.toDataUrl() || undefined
            if (!signatureDataUrl) {
                setError('Ask your witness to sign in the box.')
                return
            }
            if (!confirmed) {
                setError('Your witness must confirm they saw you sign.')
                return
            }
        }

        setSubmitting(true)
        try {
            const result = await requestWitness({
                applicationId,
                agreementId,
                slot,
                mode,
                witnessName: values.witnessName,
                witnessEmail: values.witnessEmail,
                staffUid: values.staffUid,
                signatureDataUrl
            })
            if (result.status === 'signed') {
                message.success(`${result.witnessName} signed as your witness.`)
            } else if (mode === 'link' && result.emailed === false) {
                message.warning(`Request saved, but the email to ${result.witnessName} didn't send. Try again later.`)
            } else {
                message.success(`We've asked ${result.witnessName} to sign as your witness.`)
            }
            onDone(result)
        } catch (e) {
            setError(witnessErrorText(e))
        } finally {
            setSubmitting(false)
        }
    }

    const canSubmit =
        mode === 'in_person'
            ? hasInk && confirmed
            : mode === 'staff'
                ? Boolean(staff && staff.length)
                : Boolean(mode)

    return (
        <ResponsiveSheet
            open={open}
            onClose={() => !submitting && onClose()}
            modalStyle
            width={560}
            title={slot === 'incubator' ? "Add a witness to Lepharo's signature" : 'Add your witness'}
            footer={
                mode ? (
                    <Space style={{ width: '100%', justifyContent: 'flex-end' }}>
                        <Button onClick={() => setMode(null)} disabled={submitting}>
                            Back
                        </Button>
                        <Button
                            type='primary'
                            onClick={submit}
                            loading={submitting}
                            disabled={!canSubmit}
                        >
                            {mode === 'in_person' ? 'Save witness signature' : 'Send request'}
                        </Button>
                    </Space>
                ) : null
            }
        >
            <Typography.Paragraph type='secondary' style={{ marginTop: 0 }}>
                {slot === 'incubator'
                    ? 'The agreement has a witness line under the Lepharo signature. Choose who will sign it.'
                    : 'The agreement has a witness line under your signature. Choose who will sign it.'}
            </Typography.Paragraph>

            {error && <Alert type='error' showIcon message={error} style={{ marginBottom: 14 }} />}

            {!mode && (
                <div className='witness-options'>
                    {optionsFor(slot).map(option => (
                        <button
                            key={option.key}
                            type='button'
                            className='witness-option'
                            onClick={() => {
                                setError('')
                                setMode(option.key)
                            }}
                        >
                            <span className='witness-option-icon' aria-hidden='true'>{option.icon}</span>
                            <span>
                                <div className='witness-option-title'>{option.title}</div>
                                <div className='witness-option-hint'>{option.hint}</div>
                            </span>
                        </button>
                    ))}
                </div>
            )}

            <Form form={form} layout='vertical' requiredMark={false} style={{ display: mode ? undefined : 'none' }}>
                {(mode === 'in_person' || mode === 'link') && (
                    <Form.Item
                        name='witnessName'
                        label="Witness's full name"
                        rules={[{ required: true, whitespace: true, min: 3, message: "Enter the witness's full name" }]}
                    >
                        <Input placeholder='Name and surname' autoComplete='off' />
                    </Form.Item>
                )}

                {mode === 'link' && (
                    <Form.Item
                        name='witnessEmail'
                        label="Witness's email"
                        rules={[
                            { required: true, message: "Enter the witness's email" },
                            { type: 'email', message: 'Enter a valid email address' }
                        ]}
                        extra='The link expires after 14 days. You can send a new one any time before they sign.'
                    >
                        <Input type='email' placeholder='name@example.com' autoComplete='off' />
                    </Form.Item>
                )}

                {mode === 'staff' && staff && staff.length === 0 && (
                    <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description='No other staff are listed for this centre yet. Go back and choose another option.'
                    />
                )}

                {mode === 'staff' && !(staff && staff.length === 0) && (
                    <Form.Item
                        name='staffUid'
                        label={centreName ? `Staff at ${centreName}` : 'Staff at the centre'}
                        rules={[{ required: true, message: 'Choose a staff member' }]}
                    >
                        <Select
                            placeholder='Choose a staff member'
                            loading={staffLoading}
                            showSearch
                            optionFilterProp='label'
                            options={(staff || []).map(person => ({
                                value: person.uid,
                                label: person.name,
                                role: person.role
                            }))}
                            optionRender={option => (
                                <div>
                                    <div>{option.data.label}</div>
                                    <Typography.Text type='secondary' style={{ fontSize: 12 }}>
                                        {option.data.role}
                                    </Typography.Text>
                                </div>
                            )}
                        />
                    </Form.Item>
                )}

                {mode === 'in_person' && (
                    <>
                        <Form.Item label='Witness signature' required style={{ marginBottom: 12 }}>
                            <WitnessSignaturePad ref={padRef} onChange={setHasInk} />
                        </Form.Item>
                        <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>
                            I, the witness, saw {signerName || (slot === 'incubator' ? 'the Lepharo signatory' : 'the director')} sign this agreement.
                        </Checkbox>
                    </>
                )}
            </Form>
        </ResponsiveSheet>
    )
}

export default AgreementWitnessModal
