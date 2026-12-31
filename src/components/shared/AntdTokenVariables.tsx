import { useLayoutEffect } from 'react'
import { theme } from 'antd'

/**
 * Publishes the active Ant Design theme (light or dark, and the accent) as
 * CSS variables on <html>, named the way Ant Design names them
 * (--ant-color-bg-container, --ant-color-text-secondary, ...).
 *
 * Plain stylesheets across the app read these variables with a light-mode
 * fallback; without this they always got the fallback, so cards stayed white
 * in dark mode. Rendered once, inside the app's ConfigProvider.
 */
const TOKENS = [
    'colorPrimary', 'colorPrimaryBg', 'colorPrimaryBorder', 'colorPrimaryText',
    'colorSuccess', 'colorWarning', 'colorError', 'colorInfo',
    'colorText', 'colorTextSecondary', 'colorTextTertiary', 'colorTextQuaternary',
    'colorBgContainer', 'colorBgElevated', 'colorBgLayout',
    'colorBorder', 'colorBorderSecondary',
    'colorFill', 'colorFillSecondary', 'colorFillTertiary', 'colorFillQuaternary', 'colorFillAlter',
    'fontFamily'
] as const

const kebab = (name: string) => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)

const AntdTokenVariables = () => {
    const { token } = theme.useToken()
    useLayoutEffect(() => {
        const style = document.documentElement.style
        for (const name of TOKENS) {
            const value = (token as unknown as Record<string, unknown>)[name]
            if (typeof value === 'string' && value) style.setProperty(`--ant-${kebab(name)}`, value)
        }
    }, [token])
    return null
}

export default AntdTokenVariables
