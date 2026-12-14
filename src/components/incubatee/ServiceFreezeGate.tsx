import React, { useEffect, useState } from 'react'
import { Alert, Button, Result, Space } from 'antd'
import { LockOutlined } from '@ant-design/icons'
import { doc, onSnapshot } from 'firebase/firestore'
import { useLocation, useNavigate } from 'react-router-dom'
import { db } from '@/firebase'
import { useDepartmentRoles } from '@/services/departmentRoles'

/**
 * What a department freeze (functions/src/smeServiceFreeze.ts) means for the
 * SME's workspace. The functions copy the SME's active freezes onto its users
 * record; Firestore rules enforce them, this only explains them.
 *
 *  - all services frozen: every page except the ones below shows a hold notice;
 *  - some departments frozen: a notice names them above every page.
 */

/** Pages an SME whose services are all frozen can still open. */
const STILL_OPEN = ['/incubatee/surveys', '/incubatee/documents', '/incubatee/profile', '/incubatee/sme', '/incubatee/whatsapp-consent']

export const useServiceFreezes = (uid?: string | null) => {
    const [state, setState] = useState<{ all: boolean; departmentIds: string[] }>({ all: false, departmentIds: [] })
    useEffect(() => {
        if (!uid) { setState({ all: false, departmentIds: [] }); return }
        return onSnapshot(
            doc(db, 'users', uid),
            snap => {
                const data = snap.data() || {}
                setState({
                    all: data.servicesFrozenAll === true,
                    departmentIds: Array.isArray(data.servicesFrozenDepartmentIds) ? data.servicesFrozenDepartmentIds.map(String) : []
                })
            },
            () => setState({ all: false, departmentIds: [] })
        )
    }, [uid])
    return state
}

export const ServiceFreezeGate: React.FC<{ uid?: string | null; children: React.ReactNode }> = ({ uid, children }) => {
    const freezes = useServiceFreezes(uid)
    const { nameOf } = useDepartmentRoles()
    const location = useLocation()
    const navigate = useNavigate()

    if (freezes.all && !STILL_OPEN.some(path => location.pathname.startsWith(path))) {
        return (
            <Result
                icon={<LockOutlined />}
                title='Your access to programme services is on hold'
                subTitle='The programme team has paused your services. You can still answer surveys and questionnaires sent to you, view your documents and contact the team.'
                extra={
                    <Space wrap>
                        <Button type='primary' onClick={() => navigate('/incubatee/documents/hub')}>My documents and surveys</Button>
                        <Button onClick={() => navigate('/incubatee/sme/submit-inquiry')}>Contact the team</Button>
                    </Space>
                }
            />
        )
    }

    return (
        <>
            {!freezes.all && freezes.departmentIds.length > 0 && (
                <Alert
                    type='warning'
                    showIcon
                    icon={<LockOutlined />}
                    style={{ margin: '0 0 12px' }}
                    message={`Your access to ${freezes.departmentIds.map(id => nameOf(id, 'a department')).join(', ')} services is on hold.`}
                    description='Please contact the programme team to resolve it. Your other services are not affected.'
                />
            )}
            {children}
        </>
    )
}
