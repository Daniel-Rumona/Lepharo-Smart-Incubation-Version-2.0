import React, { useState } from 'react'
import { Button, Dropdown, message } from 'antd'
import { DownloadOutlined, FilePdfOutlined, FilePptOutlined, FileWordOutlined } from '@ant-design/icons'
import type { Dayjs } from 'dayjs'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { useActiveProgramId } from '@/lib/useActiveProgramId'
import { reportFileName } from '@/utils/reportFileName'
import type { DepartmentReportFormat } from '@/lib/departmentReports/exports'
import { shortDepartmentName } from '@/lib/departmentReports/model'

type Props = {
    /** The reporting period on the page. */
    range: [Dayjs, Dayjs] | null
    /** Defaults to the signed-in user's department. */
    departmentId?: string | null
    size?: 'small' | 'middle' | 'large'
    block?: boolean
}

/**
 * Exports the department report (PDF, PowerPoint or Word) for the page's
 * period and the active programme, or every programme when none is picked.
 */
const DepartmentReportExport: React.FC<Props> = ({ range, departmentId, size, block }) => {
    const { user } = useFullIdentity()
    const { activeProgramId, isAllPrograms } = useActiveProgramId()
    const [busy, setBusy] = useState<DepartmentReportFormat | null>(null)
    const deptId = departmentId || (user as any)?.departmentId

    const run = async (format: DepartmentReportFormat) => {
        if (!deptId) return message.error('Your account has no department, so there is no department report to export.')
        if (!range) return message.warning('Pick a reporting period first.')
        setBusy(format)
        const hide = message.loading('Building the department report…', 0)
        try {
            const [{ buildDepartmentReport }, { exportDepartmentReport }] = await Promise.all([
                import('@/lib/departmentReports/buildDepartmentReport'),
                import('@/lib/departmentReports/exports')
            ])
            const report = await buildDepartmentReport({
                departmentId: deptId,
                programId: isAllPrograms ? null : activeProgramId,
                start: range[0],
                end: range[1],
                preparedBy: (user as any)?.name || (user as any)?.email || '—',
                viewerEmail: (user as any)?.email
            })
            // e.g. "SRMCDT HSE Report - November 2026", "All Programmes Training Academy Report - Q3"
            const filename = reportFileName({
                programme: report.meta.programmeName,
                report: `${shortDepartmentName(report.meta.departmentName)} Report`,
                start: range[0],
                end: range[1]
            })
            await exportDepartmentReport(report, format, filename)
            message.success('Department report exported.')
        } catch (err) {
            console.error(err)
            message.error('Could not export the department report.')
        } finally {
            hide()
            setBusy(null)
        }
    }

    return (
        <Dropdown
            trigger={['click']}
            disabled={!!busy}
            menu={{
                onClick: ({ key }) => run(key as DepartmentReportFormat),
                items: [
                    { key: 'pdf', icon: <FilePdfOutlined />, label: 'PDF' },
                    { key: 'pptx', icon: <FilePptOutlined />, label: 'PowerPoint' },
                    { key: 'docx', icon: <FileWordOutlined />, label: 'Word' }
                ]
            }}
        >
            <Button icon={<DownloadOutlined />} loading={!!busy} size={size} block={block}>
                Export report
            </Button>
        </Dropdown>
    )
}

export default DepartmentReportExport
