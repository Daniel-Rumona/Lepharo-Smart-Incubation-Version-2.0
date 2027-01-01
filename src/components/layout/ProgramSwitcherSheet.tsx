import React, { useMemo, useState } from 'react'
import { Drawer, Input, Spin } from 'antd'
import { AppstoreOutlined, CheckOutlined, DownOutlined, SearchOutlined } from '@ant-design/icons'
import './program-switcher.css'

type Option = { value: string; label: string }
type Group = { label: string; options: Option[] }
export type ProgramOption = Option | Group

const isGroup = (option: ProgramOption): option is Group => 'options' in option

/** A search box only earns its place once the list is longer than a screen. */
const SEARCH_FROM = 7

/**
 * Phones: the programme picker as a bottom sheet. Full names wrap instead of
 * running off the screen, the current programme is ticked, and rows are big
 * enough for a thumb. Larger screens keep the Select in the top bar.
 */
export const ProgramSwitcherSheet: React.FC<{
    value?: string
    options: ProgramOption[]
    onChange: (value: string) => void
    loading?: boolean
    currentLabel: string
}> = ({ value, options, onChange, loading, currentLabel }) => {
    const [open, setOpen] = useState(false)
    const [search, setSearch] = useState('')

    const total = useMemo(
        () => options.reduce((n, option) => n + (isGroup(option) ? option.options.length : 1), 0),
        [options]
    )
    const term = search.trim().toLowerCase()
    const matches = (option: Option) => !term || option.label.toLowerCase().includes(term)

    const pick = (next: string) => {
        setOpen(false)
        setSearch('')
        if (next !== value) onChange(next)
    }

    const row = (option: Option) => {
        const selected = option.value === value
        return (
            <button
                key={option.value}
                type='button'
                role='option'
                aria-selected={selected}
                className={`psw-row${selected ? ' is-selected' : ''}`}
                onClick={() => pick(option.value)}
            >
                <span className='psw-row-label'>{option.label}</span>
                {selected && <CheckOutlined className='psw-row-check' aria-hidden='true' />}
            </button>
        )
    }

    const singles = options.filter((option): option is Option => !isGroup(option)).filter(matches)
    const groups = options
        .filter(isGroup)
        .map(group => ({ ...group, options: group.options.filter(matches) }))
        .filter(group => group.options.length)

    return (
        <>
            <button
                type='button'
                className='psw-trigger'
                aria-haspopup='listbox'
                aria-expanded={open}
                aria-label={`Programme: ${currentLabel}. Change programme`}
                onClick={() => setOpen(true)}
            >
                <span className='psw-trigger-label'>{currentLabel}</span>
                {loading ? <Spin size='small' /> : <DownOutlined className='psw-trigger-caret' />}
            </button>

            <Drawer
                open={open}
                onClose={() => { setOpen(false); setSearch('') }}
                placement='bottom'
                height='auto'
                title={null}
                closable={false}
                rootClassName='psw-root'
                className='psw-sheet'
            >
                <div className='psw-handle' aria-hidden='true' />
                <div className='psw-head'>
                    <AppstoreOutlined className='psw-head-icon' />
                    <div>
                        <strong>Switch programme</strong>
                        <small>{total} available</small>
                    </div>
                </div>
                {total >= SEARCH_FROM && (
                    <Input
                        className='psw-search'
                        allowClear
                        prefix={<SearchOutlined />}
                        placeholder='Search programmes'
                        value={search}
                        onChange={event => setSearch(event.target.value)}
                        aria-label='Search programmes'
                    />
                )}
                <div className='psw-list' role='listbox' aria-label='Programmes'>
                    {singles.map(row)}
                    {groups.map(group => (
                        <section key={group.label} aria-label={group.label}>
                            <h4 className='psw-group'>{group.label}</h4>
                            {group.options.map(row)}
                        </section>
                    ))}
                    {!singles.length && !groups.length && (
                        <div className='psw-empty'>No programme matches “{search}”.</div>
                    )}
                </div>
            </Drawer>
        </>
    )
}

export default ProgramSwitcherSheet
