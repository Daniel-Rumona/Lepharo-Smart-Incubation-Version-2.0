import React, { useEffect, useState } from 'react'
import { Checkbox, Col, DatePicker, Form, Input, InputNumber, Modal, Row, Select, Tooltip, message } from 'antd'
import { doc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore'
import dayjs, { Dayjs } from 'dayjs'
import { db } from '@/firebase'
import {
    EMPTY_INCIDENTS,
    INCIDENT_INDICATORS,
    countsOf,
    incidentReportId,
    isZeroIncident,
    type IncidentCounts,
    type IncidentReport
} from '@/lib/hseSafety'
import type { IncidentSme } from './incidentWorkspace'

type Values = IncidentCounts & { applicationId?: string; month: Dayjs; zero: boolean; notes?: string }

type Props = {
    open: boolean
    onClose: () => void
    smes: IncidentSme[]
    reportsByApp: Map<string, Map<string, IncidentReport>>
    /** Preselects (and locks) the SME, and the month to open on. */
    initial: { applicationId?: string; month: Dayjs }
    activeProgramId?: string | null
    uid?: string | null
}

/** One SME's incident statistics for one month; reopening a month edits its report. */
export const RecordIncidentModal: React.FC<Props> = ({ open, onClose, smes, reportsByApp, initial, activeProgramId, uid }) => {
    const [form] = Form.useForm<Values>()
    const [saving, setSaving] = useState(false)
    const zero = Form.useWatch('zero', form)
    const applicationId = Form.useWatch('applicationId', form)
    const month = Form.useWatch('month', form)
    const existing = applicationId && month ? reportsByApp.get(applicationId)?.get(month.format('YYYY-MM')) : undefined

    const fill = (id: string | undefined, m: Dayjs | undefined) => {
        const report = id && m ? reportsByApp.get(id)?.get(m.format('YYYY-MM')) : undefined
        const counts = report ? countsOf(report) : { ...EMPTY_INCIDENTS }
        form.setFieldsValue({ ...counts, zero: report ? isZeroIncident(counts) : false, notes: report?.notes || '' })
    }

    useEffect(() => {
        if (!open) return
        form.resetFields()
        form.setFieldsValue({ applicationId: initial.applicationId, month: initial.month })
        fill(initial.applicationId, initial.month)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open])

    const submit = async () => {
        const values = await form.validateFields()
        const sme = smes.find(s => s.id === values.applicationId)
        if (!sme) return
        const m = values.month.startOf('month')
        const counts = values.zero ? { ...EMPTY_INCIDENTS } : countsOf(values)
        setSaving(true)
        try {
            await setDoc(
                doc(db, 'hseIncidentReports', incidentReportId(sme.id, m.format('YYYY-MM'))),
                {
                    applicationId: sme.id,
                    participantId: sme.participantId || null,
                    programId: sme.programId || activeProgramId || null,
                    smmeName: sme.smmeName,
                    sector: sme.sector,
                    month: m.format('YYYY-MM'),
                    monthDate: Timestamp.fromDate(m.toDate()),
                    ...counts,
                    zeroIncidents: isZeroIncident(counts),
                    notes: values.notes?.trim() || '',
                    updatedAt: serverTimestamp(),
                    updatedBy: uid || null
                },
                { merge: true }
            )
            message.success(`Saved ${sme.smmeName}, ${m.format('MMM YYYY')}.`)
            onClose()
        } catch (error) {
            console.error('Failed to save incident report:', error)
            message.error('Could not save the incident report.')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Modal
            centered
            title={existing ? 'Edit monthly incidents' : 'Record monthly incidents'}
            open={open}
            onCancel={onClose}
            onOk={submit}
            okText='Save'
            confirmLoading={saving}
            forceRender
            okButtonProps={{ className: 'guide-record-incident-submit' }}
            width={560}
        >
            <Form
                form={form}
                layout='vertical'
                requiredMark={false}
                onValuesChange={(changed, all) => {
                    if ('applicationId' in changed || 'month' in changed) fill(all.applicationId, all.month)
                    if (changed.zero) form.setFieldsValue({ ...EMPTY_INCIDENTS })
                }}
            >
                <Row gutter={12} data-guide='incident-form-sme'>
                    <Col xs={24} sm={15}>
                        <Form.Item name='applicationId' label='SME' rules={[{ required: true, message: 'Choose the SME' }]}>
                            <Select
                                showSearch
                                disabled={Boolean(initial.applicationId)}
                                optionFilterProp='label'
                                placeholder='Choose the SME'
                                options={smes.map(s => ({ value: s.id, label: s.smmeName }))}
                            />
                        </Form.Item>
                    </Col>
                    <Col xs={24} sm={9}>
                        <Form.Item name='month' label='Month' rules={[{ required: true, message: 'Choose the month' }]}>
                            <DatePicker picker='month' format='MMM YYYY' allowClear={false} style={{ width: '100%' }} disabledDate={d => d.isAfter(dayjs().endOf('month'))} />
                        </Form.Item>
                    </Col>
                </Row>
                <div data-guide='incident-form-zero'>
                    <Form.Item name='zero' valuePropName='checked' extra='No incidents recorded this month.'>
                        <Checkbox>Zero incidents</Checkbox>
                    </Form.Item>
                </div>
                <Row gutter={12} data-guide='incident-form-indicators'>
                    {INCIDENT_INDICATORS.map(i => (
                        <Col key={i.key} xs={12} sm={8}>
                            <Form.Item name={i.key} label={<Tooltip title={i.measurement}>{i.short}</Tooltip>} initialValue={0}>
                                <InputNumber min={0} precision={0} style={{ width: '100%' }} disabled={Boolean(zero)} />
                            </Form.Item>
                        </Col>
                    ))}
                </Row>
                <Form.Item name='notes' label='Notes'>
                    <Input.TextArea data-guide='incident-form-notes' rows={3} placeholder='What happened, and the corrective action taken' />
                </Form.Item>
            </Form>
        </Modal>
    )
}
