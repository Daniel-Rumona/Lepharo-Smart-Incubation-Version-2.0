import React, { useEffect, useMemo, useState } from 'react'
import { Avatar, Button, Empty, Input, Modal, Pagination, Select, Skeleton, Space, Tag, Typography, message, theme } from 'antd'
import { EyeOutlined, SearchOutlined, StopOutlined } from '@ant-design/icons'
import { collection, getDocs } from 'firebase/firestore'
import { useNavigate } from 'react-router-dom'
import { db } from '@/firebase'
import { AppIdentity, useIdentity } from '@/contexts/IdentityContext'
import { formatRole } from '@/lib/roleLabels'

const { Text } = Typography

/** Height of one user row; the page size is however many of these fit. */
const ROW_HEIGHT = 52
const roleHome = (role: string) => {
    const normalized = String(role || '').toLowerCase().replace(/\s+/g, '_')
    const homes: Record<string, string> = {
        system_admin: '/system_admin', coordinator: '/coordinator', operations: '/operations',
        director: '/director', projectadmin: '/projectadmin', funder: '/funder', incubatee: '/incubatee',
        receptionist: '/receptionist', employee: '/auxiliary', auxiliary: '/auxiliary',
        projectmanager: '/projectmanager', consultant: '/coordinator'
    }
    return homes[normalized] || '/tutorials'
}

export const ViewAsControls: React.FC<{ compact?: boolean }> = ({ compact }) => {
    const { actor, canViewAs, isViewingAs, startViewingAs, stopViewingAs } = useIdentity()
    const navigate = useNavigate()
    const [open, setOpen] = useState(false)
    const [loading, setLoading] = useState(false)
    const [users, setUsers] = useState<AppIdentity[]>([])
    const [search, setSearch] = useState('')
    const [roleFilter, setRoleFilter] = useState<string | undefined>(undefined)
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(8)
    // Callback ref: the modal body mounts lazily, so measure whenever the element appears.
    const [listEl, setListEl] = useState<HTMLDivElement | null>(null)
    const { token } = theme.useToken()
    const [messageApi, contextHolder] = message.useMessage()

    const loadUsers = async () => {
        setOpen(true)
        if (users.length) return
        setLoading(true)
        try {
            const snapshot = await getDocs(collection(db, 'users'))
            const rows = snapshot.docs.map(userDoc => {
                const data = userDoc.data()
                const authUid = String(data.authUid || data.uid || data.employeeId || userDoc.id)
                return { ...data, id: userDoc.id, uid: authUid, email: String(data.email || ''),
                    name: String(data.name || data.fullName || data.email || 'Unknown User'),
                    role: String(data.role || 'guest').trim().toLowerCase().replace(/\s+/g, '_') } as AppIdentity
            }).filter(user => user.id !== actor?.id)
            rows.sort((a, b) => a.name.localeCompare(b.name))
            setUsers(rows)
        } catch (error) {
            console.error('Failed to load users for read-only preview:', error)
            messageApi.error('Could not load the user list.')
        } finally { setLoading(false) }
    }

    const roleOptions = useMemo(
        () => [...new Set(users.map(user => user.role).filter(Boolean))]
            .map(role => ({ value: role, label: formatRole(role) }))
            .sort((a, b) => a.label.localeCompare(b.label)),
        [users]
    )

    const filteredUsers = useMemo(() => {
        const needle = search.trim().toLowerCase()
        return users.filter(user =>
            (!roleFilter || user.role === roleFilter) &&
            (!needle || [user.name, user.email, formatRole(user.role)].some(value => String(value || '').toLowerCase().includes(needle)))
        )
    }, [search, roleFilter, users])

    // Fit as many rows as the list area holds, so neither the modal nor the list scrolls.
    useEffect(() => {
        if (!listEl) return
        const fit = () => {
            if (listEl.clientHeight > 0) setPageSize(Math.max(3, Math.floor(listEl.clientHeight / ROW_HEIGHT)))
        }
        fit()
        const observer = new ResizeObserver(fit)
        observer.observe(listEl)
        return () => observer.disconnect()
    }, [listEl])

    useEffect(() => { setPage(1) }, [search, roleFilter])

    const pageCount = Math.max(1, Math.ceil(filteredUsers.length / pageSize))
    const safePage = Math.min(page, pageCount)
    const pageUsers = filteredUsers.slice((safePage - 1) * pageSize, safePage * pageSize)

    const viewAs = (user: AppIdentity) => {
        console.info('[ViewAs] Starting preview identity', {
            profileDocumentId: user.id,
            authUid: user.uid,
            email: user.email,
            name: user.name
        })
        startViewingAs(user)
        setOpen(false)
        navigate(roleHome(user.role))
    }

    if (!canViewAs) return null
    const exit = () => { stopViewingAs(); navigate('/system_admin') }
    return (
        <div data-view-as-control='true'>
            {contextHolder}
            <Space size={6}>
                <Button type={isViewingAs ? 'primary' : 'default'} danger={isViewingAs}
                    icon={isViewingAs ? <StopOutlined /> : <EyeOutlined />}
                    onClick={isViewingAs ? exit : loadUsers}
                    title={isViewingAs ? 'Exit read-only view' : 'View as another user'}>
                    {!compact && (isViewingAs ? 'Exit view' : 'View as')}
                </Button>
                {isViewingAs && !compact && <Button onClick={loadUsers}>Switch user</Button>}
            </Space>
            <Modal
                title={
                    <Space direction='vertical' size={2}>
                        <span>View as another user</span>
                        <Text type='secondary' style={{ fontSize: 12, fontWeight: 400 }}>
                            Read-only preview. Your login and their record are not changed.
                        </Text>
                    </Space>
                }
                open={open}
                onCancel={() => setOpen(false)}
                footer={null}
                width={640}
                centered
                styles={{
                    // Fixed height that always fits the viewport, so the pagination at the
                    // bottom is on screen without scrolling the modal.
                    body: {
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 12,
                        height: 'min(600px, calc(100vh - 160px))',
                        minHeight: 260
                    }
                }}
            >
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <Input autoFocus allowClear prefix={<SearchOutlined />} placeholder='Search by name or email'
                        value={search} onChange={event => setSearch(event.target.value)}
                        style={{ flex: '1 1 240px' }} />
                    <Select allowClear placeholder='All roles' value={roleFilter} onChange={setRoleFilter}
                        options={roleOptions} style={{ flex: '0 1 200px', minWidth: 150 }} />
                </div>

                <div ref={setListEl} style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
                    {loading ? (
                        <Skeleton active avatar title={false} paragraph={{ rows: 3 }} />
                    ) : pageUsers.length === 0 ? (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description='No matching users' />
                    ) : (
                        pageUsers.map(user => (
                            <div
                                key={user.id}
                                role='button'
                                tabIndex={0}
                                className='view-as-row'
                                onClick={() => viewAs(user)}
                                onKeyDown={event => {
                                    if (event.key === 'Enter' || event.key === ' ') {
                                        event.preventDefault()
                                        viewAs(user)
                                    }
                                }}
                                style={{
                                    height: ROW_HEIGHT,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 12,
                                    padding: '0 10px',
                                    borderRadius: token.borderRadius,
                                    cursor: 'pointer'
                                }}
                            >
                                <Avatar size={32} style={{ flex: 'none', background: token.colorPrimaryBg, color: token.colorPrimary }}>
                                    {user.name.slice(0, 1).toUpperCase()}
                                </Avatar>
                                <div style={{ flex: 1, minWidth: 0, lineHeight: 1.3 }}>
                                    <Text strong ellipsis style={{ display: 'block' }}>{user.name}</Text>
                                    <Text type='secondary' ellipsis style={{ display: 'block', fontSize: 12 }}>
                                        {user.email || user.id}
                                    </Text>
                                </div>
                                <Tag bordered={false} style={{ flex: 'none', marginInlineEnd: 0 }}>{formatRole(user.role)}</Tag>
                                <EyeOutlined style={{ flex: 'none', color: token.colorTextTertiary }} />
                            </div>
                        ))
                    )}
                </div>

                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    paddingTop: 10,
                    borderTop: `1px solid ${token.colorSplit}`
                }}>
                    <Text type='secondary' style={{ fontSize: 12 }}>
                        {loading ? 'Loading users…' : `${filteredUsers.length} user${filteredUsers.length === 1 ? '' : 's'}`}
                    </Text>
                    {filteredUsers.length > pageSize && (
                        <Pagination simple size='small' current={safePage} pageSize={pageSize}
                            total={filteredUsers.length} showSizeChanger={false} onChange={setPage} />
                    )}
                </div>
                <style>{`
                    .view-as-row:hover, .view-as-row:focus-visible { background: ${token.colorFillTertiary}; outline: none; }
                `}</style>
            </Modal>
        </div>
    )
}

export const ViewAsBanner: React.FC = () => {
    const { isViewingAs, viewedUser, stopViewingAs } = useIdentity()
    const navigate = useNavigate()
    if (!isViewingAs || !viewedUser) return null
    return (
        <div data-view-as-control='true' style={{ background: '#fff1f0', border: '1px solid #ffccc7', color: '#820014',
            padding: '8px 16px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
            <EyeOutlined /><Text strong>READ-ONLY VIEW:</Text><Text>{viewedUser.name} ({viewedUser.role})</Text>
            <Button size='small' danger onClick={() => { stopViewingAs(); navigate('/system_admin') }}>Exit view</Button>
        </div>
    )
}
