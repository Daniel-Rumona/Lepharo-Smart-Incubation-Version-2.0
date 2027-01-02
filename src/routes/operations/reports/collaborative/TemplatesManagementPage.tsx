import React, { useEffect, useMemo, useState } from 'react'
import { Button, Dropdown, Empty, Input, Segmented, Space, message } from 'antd'
import { CopyOutlined, FileTextOutlined, MoreOutlined, PlusOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons'
import { db } from '@/firebase'
import { useActiveProgramId } from '@/lib/useActiveProgramId'
import { archiveReportTemplate, duplicateReportTemplate, listenReportTemplatesForUser, activateReportTemplate } from './services/reportTemplatesService'
import type { ReportTemplate, ReportUserContext } from './types'
import { PageHeader, formatTimestamp } from './shared'

import { MetricsGrid } from '@/components/dashboards/metrics/MetricsGrid'
import { MotionCard } from '@/components/dashboards/metrics/Header'
import { StatusPill } from '@/routes/operations/movs/movParts'

type Props = {
    user: ReportUserContext
    onBack: () => void
    onUploadTemplate: () => void
    onConfigureTemplate: (templateId: string) => void
    onCreateFromTemplate: (templateId: string) => void
}

const TemplatesManagementPage: React.FC<Props> = ({ user, onBack, onUploadTemplate, onConfigureTemplate, onCreateFromTemplate }) => {
    const [templates, setTemplates] = useState<ReportTemplate[]>([])
    const [search, setSearch] = useState('')
    const [filter, setFilter] = useState<string | number>('Active')
    const { activeProgramId } = useActiveProgramId()

    useEffect(() => listenReportTemplatesForUser(db, user, setTemplates), [user.uid, user.isAccountManager, user.managedPrograms.join('|')])

    const scopedTemplates = useMemo(
        () => activeProgramId
            ? templates.filter(item => !item.programIds.length || item.programIds.includes(activeProgramId))
            : templates,
        [templates, activeProgramId]
    )

    const rows = useMemo(() => scopedTemplates.filter(item => {
        const statusMatch = filter === 'Active' ? item.status === 'active' : item.status === 'archived'
        return statusMatch && item.name.toLowerCase().includes(search.toLowerCase())
    }), [scopedTemplates, search, filter])

    const activeCount = scopedTemplates.filter(item => item.status === 'active').length
    const archivedCount = scopedTemplates.filter(item => item.status === 'archived').length
    const mappedBlocks = scopedTemplates.reduce((sum, template) => sum + template.sections.reduce((s, section) => s + section.blocks.length, 0), 0)
    const assignedBlocks = scopedTemplates.reduce((sum, template) => sum + template.sections.reduce((s, section) => s + section.blocks.filter(block => block.editorDepartmentIds.length || block.editorUserIds.length).length, 0), 0)

    const doDuplicate = async (templateId: string) => {
        try {
            const id = await duplicateReportTemplate(db, templateId, user)
            message.success('Template duplicated.')
            onConfigureTemplate(id)
        } catch (err: any) {
            message.error(err?.message || 'Could not duplicate template.')
        }
    }

    const doArchiveToggle = async (template: ReportTemplate) => {
        try {
            if (template.status === 'active') await archiveReportTemplate(db, template.id, user)
            else await activateReportTemplate(db, template.id, user)
            message.success(template.status === 'active' ? 'Template archived.' : 'Template activated.')
        } catch (err: any) {
            message.error(err?.message || 'Could not update template.')
        }
    }

    return (
        <div className="report-shell">
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
                <PageHeader
                    eyebrow="REPORT CONFIGURATION"
                    title="Report Templates"
                    subtitle="A template is the Word report you fill in each period, split into sections with the department that writes each."
                    onBack={onBack}
                    actions={<Button type="primary" icon={<PlusOutlined />} onClick={onUploadTemplate}>Upload Template</Button>}
                />

                <MetricsGrid
                    gutter={[12, 12]}
                    metrics={[
                        { key: 'active', important: true, icon: <FileTextOutlined />, title: 'Active Templates', value: activeCount, subtitle: 'Available for new reports', tone: 'info' },
                        { key: 'linked', icon: <SettingOutlined />, title: 'Linked to Word', value: mappedBlocks, subtitle: 'Across all templates', tone: 'info' },
                        { key: 'assigned', important: true, icon: <CopyOutlined />, title: 'With a department', value: assignedBlocks, subtitle: 'With editor ownership', tone: 'success' },
                        { key: 'archived', icon: <FileTextOutlined />, title: 'Archived', value: archivedCount, subtitle: 'Hidden from create report', tone: 'neutral' },
                    ]}
                />

                <div className="ws-toolbar cr-templates-toolbar">
                    <Segmented
                        className="ws-toolbar-status"
                        block
                        value={filter}
                        onChange={setFilter}
                        options={['Active', 'Archived']}
                        aria-label="Show templates"
                    />
                    <Input
                        className="ws-toolbar-search"
                        allowClear
                        prefix={<SearchOutlined />}
                        placeholder="Search report templates"
                        aria-label="Search templates"
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                    />
                </div>

                <MotionCard className="cr-list-card">
                    {rows.length ? (
                        <div className="ws-rows" role="list" aria-label="Report templates">
                            {rows.map(item => {
                                const blockCount = item.sections.reduce((sum, section) => sum + section.blocks.length, 0)
                                const ownershipCount = item.sections.reduce((sum, section) => sum + section.blocks.filter(block => block.editorDepartmentIds.length || block.editorUserIds.length).length, 0)
                                const meta = [
                                    item.programNames?.length ? item.programNames.join(', ') : 'Any programme',
                                    item.frequency,
                                    `${item.sections.length} section${item.sections.length === 1 ? '' : 's'}`,
                                    blockCount ? `${ownershipCount} of ${blockCount} parts with a writer` : null
                                ].filter(Boolean).join(' · ')
                                return (
                                    <div key={item.id} role="listitem" className="ws-row is-static cr-template-row">
                                        <button type="button" className="cr-template-open" onClick={() => onConfigureTemplate(item.id)}>
                                            <span className="cr-row-icon" aria-hidden="true">
                                                <FileTextOutlined />
                                            </span>
                                            <div className="ws-row-main">
                                                <div className="ws-row-name">{item.name}</div>
                                                <div className="ws-row-meta">{meta}</div>
                                                <div className="ws-row-meta">
                                                    {item.sourceFile?.name ? `${item.sourceFile.name} · ` : ''}Updated {formatTimestamp(item.updatedAt)}
                                                </div>
                                            </div>
                                        </button>
                                        <div className="cr-template-side">
                                            <StatusPill tone={item.status === 'active' ? 'success' : 'neutral'}>{item.status === 'active' ? 'Active' : 'Archived'}</StatusPill>
                                            <Dropdown
                                                trigger={['click']}
                                                menu={{
                                                    items: [
                                                        { key: 'configure', label: 'Configure', onClick: () => onConfigureTemplate(item.id) },
                                                        ...(item.status === 'active' ? [{ key: 'create', label: 'Create report from template', onClick: () => onCreateFromTemplate(item.id) }] : []),
                                                        { key: 'duplicate', label: 'Duplicate template', onClick: () => doDuplicate(item.id) },
                                                        { type: 'divider' as const },
                                                        { key: 'archive', label: item.status === 'active' ? 'Archive' : 'Activate', onClick: () => doArchiveToggle(item) }
                                                    ]
                                                }}
                                            >
                                                <Button type="text" icon={<MoreOutlined />} aria-label={`More for ${item.name}`} />
                                            </Dropdown>
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    ) : (
                        <Empty className="ws-list-empty" description="No templates in this view" />
                    )}
                </MotionCard>
            </Space>
        </div>
    )
}

export default TemplatesManagementPage
