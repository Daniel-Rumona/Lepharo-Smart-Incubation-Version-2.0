import React, { useState } from 'react'
import { Alert, Button, Space, Tag, Tooltip } from 'antd'
import { AgreementWitnessModal } from './AgreementWitnessModal'
import { partyHasSigned, readWitness, type WitnessSlot } from './witnessConfig'

type Props = {
    applicationId?: string
    agreementId: string
    slot: WitnessSlot
    /** The agreement record (signedAgreements entry or agreements/ doc). */
    meta: any
    /** May this viewer name the witness? (the SME for its line, staff for Lepharo's) */
    canManage: boolean
    signerName?: string
    style?: React.CSSProperties
    /** banner: an alert inside a document view. compact: a tag and button for a list row. */
    variant?: 'banner' | 'compact'
    /** After a witness signs here or a request is sent; reload the agreement. */
    onChanged?: () => void
}

/**
 * Status of one witness line, with the way to fill it. Renders nothing until
 * the party has signed, and nothing once the witness has.
 */
export function WitnessBanner ({
    applicationId,
    agreementId,
    slot,
    meta,
    canManage,
    signerName,
    style,
    variant = 'banner',
    onChanged
}: Props) {
    const [open, setOpen] = useState(false)
    const witness = readWitness(meta, slot)
    if (!partyHasSigned(meta, slot) || witness.status === 'signed') return null

    const whose = slot === 'incubator' ? "Lepharo's signature" : canManage ? 'Your signature' : "The SME's signature"
    const pending = witness.status === 'pending'
    const pendingHow = witness.method === 'staff'
        ? 'They were asked in the app and by email.'
        : 'They were emailed a link.'

    const modal = canManage && applicationId ? (
        <AgreementWitnessModal
            open={open}
            applicationId={applicationId}
            agreementId={agreementId}
            slot={slot}
            signerName={signerName}
            onClose={() => setOpen(false)}
            onDone={() => {
                setOpen(false)
                onChanged?.()
            }}
        />
    ) : null

    if (variant === 'compact') {
        const label = slot === 'incubator' ? 'Lepharo witness' : 'Witness'
        return (
            <Space size={6} wrap style={style}>
                <Tooltip title={pending ? `Asked ${witness.name || 'someone'}; not signed yet` : undefined}>
                    <Tag color={pending ? 'blue' : 'orange'} style={{ marginInlineEnd: 0 }}>
                        {pending ? `${label}: waiting` : `${label} needed`}
                    </Tag>
                </Tooltip>
                {canManage && applicationId && (
                    <Button size='small' shape='round' onClick={() => setOpen(true)}>
                        {pending ? 'Change witness' : 'Add witness'}
                    </Button>
                )}
                {modal}
            </Space>
        )
    }

    return (
        <>
            <Alert
                type={pending ? 'info' : 'warning'}
                showIcon
                style={style}
                message={pending
                    ? `Waiting for ${witness.name || 'the witness'} to sign as witness`
                    : `${whose} still needs a witness`}
                description={pending
                    ? `${pendingHow}${canManage ? ' You can choose someone else instead.' : ''}`
                    : canManage
                        ? 'The witness line stays blank until someone signs it: a person with you now, a staff member at the centre, or anyone you invite by email.'
                        : 'No witness has been named yet, so the witness line is blank.'}
                action={canManage && applicationId ? (
                    <Button size='small' type={pending ? 'default' : 'primary'} onClick={() => setOpen(true)}>
                        {pending ? 'Change witness' : 'Add witness'}
                    </Button>
                ) : undefined}
            />
            {modal}
        </>
    )
}

export default WitnessBanner
