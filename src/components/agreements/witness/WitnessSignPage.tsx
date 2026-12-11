import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Checkbox, Descriptions, Input, Result, Segmented, Skeleton, Space, Typography } from 'antd'
import { FilePdfOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { useSearchParams } from 'react-router-dom'
import { onAuthStateChanged } from 'firebase/auth'
import dayjs from 'dayjs'
import { auth } from '@/firebase'
import {
    getWitnessRequest,
    signAsWitness,
    witnessErrorText,
    type WitnessRequestView
} from './witnessApi'
import { WitnessSignaturePad, type WitnessSignaturePadHandle } from './WitnessSignaturePad'
import './witness.css'

/**
 * /witness?t=TOKEN — the page a witness opens from their email or in-app
 * notification. Anyone holding the link may sign, except a staff request,
 * which only that staff member can answer while signed in.
 */
export default function WitnessSignPage () {
    const [params] = useSearchParams()
    const token = params.get('t') || ''
    const [view, setView] = useState<WitnessRequestView | null>(null)
    const [loadError, setLoadError] = useState('')
    const [authReady, setAuthReady] = useState(false)

    const [name, setName] = useState('')
    const [confirmed, setConfirmed] = useState(false)
    const [hasInk, setHasInk] = useState(false)
    const [source, setSource] = useState<'saved' | 'draw'>('draw')
    const [submitting, setSubmitting] = useState(false)
    const [submitError, setSubmitError] = useState('')
    const [done, setDone] = useState(false)
    const padRef = useRef<WitnessSignaturePadHandle>(null)

    // Wait for the session to restore, so a signed-in staff member is recognised.
    useEffect(() => onAuthStateChanged(auth, () => setAuthReady(true)), [])

    const load = useCallback(async () => {
        if (!token) {
            setLoadError('This witness link is incomplete. Open it again from your email.')
            return
        }
        try {
            const result = await getWitnessRequest({ token })
            setView(result)
            setName(result.witnessName || '')
            setSource(result.savedSignatureURL ? 'saved' : 'draw')
        } catch (e) {
            setLoadError(witnessErrorText(e))
        }
    }, [token])

    useEffect(() => {
        if (authReady) void load()
    }, [authReady, load])

    const submit = async () => {
        setSubmitError('')
        const useSaved = source === 'saved' && Boolean(view?.savedSignatureURL)
        const signatureDataUrl = useSaved ? undefined : padRef.current?.toDataUrl() || undefined
        if (!useSaved && !signatureDataUrl) {
            setSubmitError('Sign in the box first.')
            return
        }
        setSubmitting(true)
        try {
            await signAsWitness({
                token,
                confirmed,
                witnessName: name,
                signatureDataUrl,
                useSavedSignature: useSaved
            })
            setDone(true)
        } catch (e) {
            setSubmitError(witnessErrorText(e))
        } finally {
            setSubmitting(false)
        }
    }

    const shell = (content: React.ReactNode) => (
        <div className='witness-page'>
            <Card className='witness-page-card'>{content}</Card>
        </div>
    )

    if (loadError) return shell(<Result status='warning' title='This link can’t be used' subTitle={loadError} />)
    if (!view) return shell(<Skeleton active paragraph={{ rows: 6 }} />)

    const signerLabel = view.signerName || (view.slot === 'incubator' ? 'The Lepharo signatory' : 'The director')

    if (done || view.state === 'signed') {
        return shell(
            <Result
                status='success'
                title={done ? 'Thank you, your witness signature is saved' : 'This agreement has already been witnessed'}
                subTitle={`Your signature now appears as witness on the ${view.agreementTitle}.`}
            />
        )
    }
    if (view.state !== 'pending') {
        return shell(
            <Result
                status='warning'
                title={view.state === 'expired' ? 'This witness link has expired' : 'This witness link was replaced'}
                subTitle='Ask the person who signed to send you a new link.'
            />
        )
    }

    // A staff request: the named staff member signs in to answer it.
    if (view.requiresStaffSignIn && !view.isStaffSelf) {
        const redirect = encodeURIComponent(`/witness?t=${token}`)
        return shell(
            <Result
                icon={<SafetyCertificateOutlined />}
                title='Sign in to witness this agreement'
                subTitle={`${signerLabel} asked ${view.witnessName} to witness their signature. Sign in with that staff account to continue.`}
                extra={<Button type='primary' href={`/login?redirect=${redirect}`}>Sign in</Button>}
            />
        )
    }

    const signedOn = view.signerSignedAt ? dayjs(view.signerSignedAt).format('D MMMM YYYY') : null

    return shell(
        <Space direction='vertical' size={18} style={{ width: '100%' }}>
            <div>
                <Typography.Title level={4} style={{ margin: 0 }}>
                    Witness a signature
                </Typography.Title>
                <Typography.Text type='secondary'>
                    {signerLabel} has named you as the witness to their signature.
                </Typography.Text>
            </div>

            <Descriptions column={1} size='small' bordered>
                <Descriptions.Item label='Agreement'>{view.agreementTitle}</Descriptions.Item>
                <Descriptions.Item label='SME'>{view.companyName || '—'}</Descriptions.Item>
                <Descriptions.Item label='Signed by'>
                    <Space direction='vertical' size={6}>
                        <span>
                            {view.signerName || '—'}, for {view.party}
                            {signedOn ? `, on ${signedOn}` : ''}
                        </span>
                        {view.signerSignatureURL && (
                            <img className='witness-director-sig' src={view.signerSignatureURL} alt='Signature being witnessed' />
                        )}
                    </Space>
                </Descriptions.Item>
            </Descriptions>

            {view.signedFileURL && (
                <Button icon={<FilePdfOutlined />} href={view.signedFileURL} target='_blank' rel='noreferrer'>
                    Read the signed agreement
                </Button>
            )}

            {submitError && <Alert type='error' showIcon message={submitError} />}

            <div>
                <Typography.Text strong>Your full name</Typography.Text>
                <Input
                    value={name}
                    onChange={e => setName(e.target.value)}
                    disabled={view.isStaffSelf}
                    style={{ marginTop: 6 }}
                    autoComplete='name'
                />
            </div>

            <div>
                <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 6 }} wrap>
                    <Typography.Text strong>Your signature</Typography.Text>
                    {view.savedSignatureURL && (
                        <Segmented
                            size='small'
                            value={source}
                            onChange={value => setSource(value as 'saved' | 'draw')}
                            options={[
                                { label: 'Use my saved signature', value: 'saved' },
                                { label: 'Draw', value: 'draw' }
                            ]}
                        />
                    )}
                </Space>
                {source === 'saved' && view.savedSignatureURL ? (
                    <img className='witness-director-sig' src={view.savedSignatureURL} alt='Your saved signature' />
                ) : (
                    <WitnessSignaturePad ref={padRef} onChange={setHasInk} />
                )}
            </div>

            <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>
                I confirm that I witnessed {view.signerName || signerLabel.toLowerCase()} sign this agreement.
            </Checkbox>

            <Button
                type='primary'
                size='large'
                block
                loading={submitting}
                disabled={!confirmed || name.trim().length < 3 || (source === 'draw' && !hasInk)}
                onClick={submit}
            >
                Sign as witness
            </Button>
        </Space>
    )
}
