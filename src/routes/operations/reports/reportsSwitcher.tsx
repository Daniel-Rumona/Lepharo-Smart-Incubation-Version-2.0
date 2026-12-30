import React from 'react'
import { Result } from 'antd'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { useDepartmentRoles } from '@/services/departmentRoles'

import MonitoringReports from './monitoring'
import HRMReportsPage from './hrm'
import { StakeholderEngagementAnalytics } from './stakeholder'
import ReportingDashboard from './universal/ReportingDashboard'
import ROMSegmentedReportsPage from './rom'
import { DashboardLoader } from '@/components/layout/DashboardLoader'
import { useActiveProgramId } from '@/lib/useActiveProgramId'
import { useActiveTraining } from '@/components/dashboards/training/useTrainingProgram'
import TrainingReport from './training/TrainingReport'

export const ReportSwitcher: React.FC = () => {
    const { user, loading } = useFullIdentity()
    const { roleOf, loading: rolesLoading } = useDepartmentRoles()
    // A training picked in the programme picker gets its own report, whichever
    // department is looking: the department reports count interventions,
    // which a training doesn't have, so they only showed zeros.
    const { activeProgramId } = useActiveProgramId()
    const { training, checking } = useActiveTraining(
        activeProgramId && activeProgramId !== 'all' ? activeProgramId : undefined
    )

    if (loading || rolesLoading || checking) {
        return <DashboardLoader label='Preparing reports' />
    }

    if (!user) {
        return <Result status='warning' title='User not found or not authenticated.' />
    }

    if (training) {
        return <TrainingReport key={training.id} training={training} />
    }

    switch (roleOf((user as any)?.departmentId)) {
        case 'hr':
            return <HRMReportsPage />

        case 'monitoring':
            return <MonitoringReports />

        case 'rom':
            return <ROMSegmentedReportsPage />

        case 'stakeholder':
            return <StakeholderEngagementAnalytics />

        default:
            return <ReportingDashboard />
    }
}

export default ReportSwitcher
