import React, { useEffect, useState } from 'react'
import { App, Dropdown, Spin, Tooltip } from 'antd'
import {
    ApartmentOutlined,
    CheckOutlined,
    CompassOutlined,
    LogoutOutlined,
    RightOutlined,
    SettingOutlined
} from '@ant-design/icons'
import { useWindowSize } from 'react-use'
import { CustomAvatar } from '../../custom-avatar'
import { AccountSettings } from '../account-settings'
import { ACCENT_OPTIONS, MODE_OPTIONS } from '../theme-toggle'
import { useLocation } from 'react-router-dom'
import { useOptionalGuide, useWelcomeTour, welcomeTourKindFor } from '@/components/guide-me'
import { onRequestOpenAccountSettings } from '@/lib/accountSettings'
import { formatRole } from '@/lib/roleLabels'
import { useColorMode, type ColorModePreference } from '@/contexts/ThemeContext'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { useDepartmentRoles } from '@/services/departmentRoles'
import { allowedDepartmentIds, callableErrorMessage, switchDepartment } from '@/services/departmentAccessApi'
import './account-menu.css'

type CurrentUserProps = {
    /** Shows the Log out row; every live top bar passes it. */
    onLogout?: () => void
    /** Which edge of the avatar the panel lines up with. */
    placement?: 'bottomLeft' | 'bottomRight'
}

/**
 * The avatar and its account panel: who you are, account settings, the page
 * guide, appearance and log out — the same panel at every screen size, so the
 * top bar only carries what is used on most screens.
 */
export const CurrentUser = ({ onLogout, placement = 'bottomRight' }: CurrentUserProps) => {
    const [open, setOpen] = useState(false)
    const [settingsOpen, setSettingsOpen] = useState(false)
    const { user, actor, isViewingAs } = useFullIdentity()
    const { preference, setPreference, accent, setAccent, isDark } = useColorMode()
    const guide = useOptionalGuide()
    // Applicants and accepted SMEs each get the tour for the portal they are in.
    const location = useLocation()
    const welcomeTour = useWelcomeTour(welcomeTourKindFor(location.pathname))
    // Tooltips fire on tap on touch screens and steal the tap meant for the panel.
    const { width } = useWindowSize()
    const isMobile = width < 768

    useEffect(() => onRequestOpenAccountSettings(() => setSettingsOpen(true)), [])

    // People an admin or HOD has given more than one department switch here.
    // Not while viewing as someone else: a switch changes the real account.
    const { message } = App.useApp()
    const { nameOf } = useDepartmentRoles()
    const [switchingTo, setSwitchingTo] = useState<string | null>(null)
    const myDepartments = isViewingAs ? [] : allowedDepartmentIds(actor)
    const currentDepartmentId = String(actor?.departmentId || '')
    const canSwitchDepartment = myDepartments.length > 1
    const departmentLabel = (id: string) => nameOf(id, id === currentDepartmentId ? String(actor?.departmentName || '') || id : id)

    const changeDepartment = async (departmentId: string) => {
        if (switchingTo || departmentId === currentDepartmentId) return
        setSwitchingTo(departmentId)
        try {
            const result = await switchDepartment({ departmentId })
            message.success(`Now working in ${result.departmentName}`)
            // The signed-in profile and every page's data are read for one
            // department, so start afresh in the new one.
            setTimeout(() => window.location.reload(), 600)
        } catch (error) {
            setSwitchingTo(null)
            message.error(callableErrorMessage(error, "Couldn't switch department. Please try again."))
        }
    }

    // Settings edit the signed-in person's own profile, so they are off while
    // viewing as someone else. Log out stays available either way.
    const canOpenSettings = !!user && !!actor && !isViewingAs
    const displayName = user?.name || 'Account'

    /** Close the panel, then act — so a modal never opens under it. */
    const run = (action: () => void) => () => {
        setOpen(false)
        action()
    }

    const panel = (
        <div className='account-panel' role='dialog' aria-label='Account'>
            <div className='account-panel-who'>
                <CustomAvatar
                    name={user?.name}
                    src={user?.photoURL}
                    size={44}
                    className='workspace-current-user-avatar'
                    style={{ fontWeight: 700, flex: '0 0 auto' }}
                />
                <div className='account-panel-id'>
                    {isViewingAs && <span className='account-panel-viewing'>Viewing as</span>}
                    <strong>{displayName}</strong>
                    <span className='account-panel-role'>
                        {formatRole(user?.role)}
                        {canSwitchDepartment && currentDepartmentId ? ` · ${departmentLabel(currentDepartmentId)}` : ''}
                    </span>
                    {!isViewingAs && user?.email && (
                        <span className='account-panel-email' title={user.email}>
                            {user.email}
                        </span>
                    )}
                </div>
            </div>

            {canSwitchDepartment && (
                <div className='account-panel-departments' role='radiogroup' aria-label='Department'>
                    <span className='account-panel-heading'>Department</span>
                    {myDepartments.map(id => {
                        const current = id === currentDepartmentId
                        return (
                            <button
                                key={id}
                                type='button'
                                role='radio'
                                aria-checked={current}
                                className={current ? 'account-panel-row is-current' : 'account-panel-row'}
                                disabled={!!switchingTo && switchingTo !== id}
                                onClick={() => changeDepartment(id)}
                            >
                                <span className='account-panel-icon'>
                                    {switchingTo === id ? <Spin size='small' /> : <ApartmentOutlined />}
                                </span>
                                <span className='account-panel-label'>
                                    {departmentLabel(id)}
                                    {current && <small>Working in now</small>}
                                </span>
                                {current && <CheckOutlined className='account-panel-check' />}
                            </button>
                        )
                    })}
                </div>
            )}

            <div className='account-panel-actions'>
                <button
                    type='button'
                    className='account-panel-row'
                    disabled={!canOpenSettings}
                    title={canOpenSettings ? undefined : 'Unavailable while viewing as someone else'}
                    onClick={run(() => setSettingsOpen(true))}
                >
                    <span className='account-panel-icon'>
                        <SettingOutlined />
                    </span>
                    <span className='account-panel-label'>
                        Account settings
                        <small>Profile, password and signature</small>
                    </span>
                    <RightOutlined className='account-panel-chevron' />
                </button>

                {guide?.hasGuides && (
                    <button
                        type='button'
                        className='account-panel-row'
                        onClick={run(() => guide.openGuideModal())}
                    >
                        <span className='account-panel-icon'>
                            <CompassOutlined />
                        </span>
                        <span className='account-panel-label'>
                            Guide for this page
                            <small>A short walkthrough of this screen</small>
                        </span>
                        <RightOutlined className='account-panel-chevron' />
                    </button>
                )}

                {welcomeTour.available && !isViewingAs && (
                    <button
                        type='button'
                        className='account-panel-row'
                        onClick={run(() => welcomeTour.start(0))}
                    >
                        <span className='account-panel-icon'>
                            <CompassOutlined />
                        </span>
                        <span className='account-panel-label'>
                            Take the welcome tour
                            <small>{welcomeTour.kind === 'applicant' ? 'How applying works' : 'Where everything is'}, in {welcomeTour.stopCount} pages</small>
                        </span>
                        <RightOutlined className='account-panel-chevron' />
                    </button>
                )}
            </div>

            <div className='account-panel-appearance'>
                <span className='account-panel-heading'>Appearance</span>
                {/* Same pill strip as the top bar's primary nav. */}
                <div className='account-panel-modes' role='radiogroup' aria-label='Colour mode'>
                    {MODE_OPTIONS.map(option => {
                        const active = preference === option.key
                        return (
                            <button
                                key={option.key}
                                type='button'
                                role='radio'
                                aria-checked={active}
                                className={active ? 'account-panel-mode is-active' : 'account-panel-mode'}
                                onClick={() => setPreference(option.key as ColorModePreference)}
                            >
                                <span className='account-panel-mode-icon'>{option.icon}</span>
                                {option.label}
                            </button>
                        )
                    })}
                </div>
                <div className='account-panel-colour'>
                    <span className='account-panel-colour-label'>Colour</span>
                    <div className='account-panel-swatches' role='radiogroup' aria-label='Colour'>
                        {ACCENT_OPTIONS.map(option => {
                            const selected = accent === option.key
                            return (
                                <button
                                    key={option.key}
                                    type='button'
                                    role='radio'
                                    aria-checked={selected}
                                    aria-label={option.label}
                                    title={option.label}
                                    className={selected ? 'account-panel-swatch is-selected' : 'account-panel-swatch'}
                                    style={{ '--swatch': isDark ? option.dark : option.light } as React.CSSProperties}
                                    onClick={() => setAccent(option.key)}
                                >
                                    {selected && <CheckOutlined />}
                                </button>
                            )
                        })}
                    </div>
                </div>
            </div>

            {onLogout && (
                <button
                    type='button'
                    className='account-panel-row account-panel-logout'
                    onClick={run(onLogout)}
                >
                    <span className='account-panel-icon'>
                        <LogoutOutlined />
                    </span>
                    <span className='account-panel-label'>Log out</span>
                </button>
            )}
        </div>
    )

    const trigger = (
        <button
            type='button'
            className='account-menu-trigger'
            aria-label={`Account menu for ${displayName}`}
            aria-haspopup='dialog'
            aria-expanded={open}
        >
            <CustomAvatar
                name={user?.name}
                src={user?.photoURL}
                size='default'
                className='workspace-current-user-avatar'
                style={{ fontWeight: 700 }}
            />
        </button>
    )

    return (
        <>
            <Dropdown
                trigger={['click']}
                placement={placement}
                open={open}
                onOpenChange={setOpen}
                dropdownRender={() => panel}
            >
                {isMobile || open ? trigger : <Tooltip title={displayName}>{trigger}</Tooltip>}
            </Dropdown>

            {canOpenSettings && (
                <AccountSettings opened={settingsOpen} setOpened={setSettingsOpen} userId={actor!.id} />
            )}
        </>
    )
}

export default CurrentUser
