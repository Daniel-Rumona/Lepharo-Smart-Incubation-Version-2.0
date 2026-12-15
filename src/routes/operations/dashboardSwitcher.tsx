// src/routes/dashboard/DashboardSwitcher.tsx
import React, { Suspense, lazy } from 'react'
import { Result } from 'antd'
import { AnimatePresence, motion } from 'framer-motion'
import { DashboardLoader } from '@/components/layout/DashboardLoader'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { DepartmentRoleKey, useDepartmentRoles } from '@/services/departmentRoles'

// Each department sees one dashboard, so each is its own chunk: importing them
// statically made every operations user download all twelve before seeing one.
const LegalDashboard = lazy(() => import('@/components/dashboards/legal/legalDashboard'))
const OperationsDashboard = lazy(() => import('./OperationsDashboard'))
const TrainingDashboard = lazy(() => import('@/components/dashboards/training'))
const ROMDashboard = lazy(() => import('@/components/dashboards/rom/romDashboard'))
const WellnessDashboard = lazy(() => import('@/components/dashboards/wellness'))
const MarketingDashboard = lazy(() => import('@/components/dashboards/marketing'))
const FinanceDashboard = lazy(() => import('@/components/dashboards/finance'))
const InhouseFinanceDashboard = lazy(() => import('./inhouse/FinanceDashboard'))
const MarketLinkagesDashboard = lazy(() => import('@/components/dashboards/linkage'))
const HSEDashboard = lazy(() => import('@/components/dashboards/hse'))
const PDSDashboard = lazy(() => import('@/components/dashboards/pds'))
const HRDashboard = lazy(() => import('@/components/dashboards/hrm'))
const StakeholderEngagementDashboard = lazy(() => import('@/components/dashboards/stakeholder'))

const DASHBOARD_BY_ROLE: Partial<Record<DepartmentRoleKey, React.ComponentType>> = {
    legal: LegalDashboard,
    training: TrainingDashboard,
    stakeholder: StakeholderEngagementDashboard,
    rom: ROMDashboard,
    pds: PDSDashboard,
    wellness: WellnessDashboard,
    marketing: MarketingDashboard,
    financialCompliance: FinanceDashboard,
    inhouseFinance: InhouseFinanceDashboard,
    marketLinkages: MarketLinkagesDashboard,
    hse: HSEDashboard,
    hr: HRDashboard
}

export const DashboardSwitcher: React.FC = () => {
    const { user, loading } = useFullIdentity()
    const { roleOf, loading: rolesLoading } = useDepartmentRoles()

    const role = roleOf((user as any)?.departmentId)

    const isPending = loading || rolesLoading

    const renderDashboard = () => {
        const Dashboard = (role && DASHBOARD_BY_ROLE[role]) || OperationsDashboard
        return (
            <Suspense fallback={<DashboardLoader />}>
                <Dashboard />
            </Suspense>
        )
    }

    return (
        <AnimatePresence mode='wait'>
            {isPending ? (
                <motion.div
                    key='dashboard-loader'
                    initial={{ opacity: 1 }}
                    exit={{ opacity: 0, scale: 0.94, filter: 'blur(4px)' }}
                    transition={{ duration: 0.3, ease: 'easeIn' }}
                >
                    <DashboardLoader />
                </motion.div>
            ) : !user ? (
                <Result key='no-user' status='warning' title='User not found or not authenticated.' />
            ) : (
                <motion.div
                    key={`dashboard-${role || 'operations'}`}
                    initial={{ opacity: 0, y: 24, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                >
                    {renderDashboard()}
                </motion.div>
            )}
        </AnimatePresence>
    )
}

export default DashboardSwitcher
