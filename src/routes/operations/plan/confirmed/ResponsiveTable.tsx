import React from 'react'
import { Empty, Table } from 'antd'
import type { TableProps } from 'antd'

type Props<T> = TableProps<T> & { isMobile: boolean }

const cellValue = (column: any, row: any, index: number) => {
    const value = Array.isArray(column.dataIndex)
        ? column.dataIndex.reduce((v: any, k: string) => v?.[k], row)
        : column.dataIndex != null
            ? row[column.dataIndex]
            : undefined
    return column.render ? column.render(value, row, index) : value
}

/**
 * The plan window's tables: a normal table on desktop; on phones, one flat row
 * per record, the first column as its heading and the rest as label and value.
 */
function ResponsiveTable<T extends object>({ isMobile, ...props }: Props<T>) {
    if (!isMobile) return <Table<T> {...props} />
    const rows = (props.dataSource || []) as T[]
    const columns = (props.columns || []) as any[]
    if (!rows.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
    const keyOf = (row: T, index: number) =>
        typeof props.rowKey === 'function' ? props.rowKey(row, index) : String((row as any)[props.rowKey as string] ?? index)
    const [first, ...rest] = columns
    return (
        <div className="dp-flat-rows">
            {rows.map((row, index) => (
                <div key={keyOf(row, index)} className="dp-flat-row">
                    <div className="dp-flat-row-title">{cellValue(first, row, index)}</div>
                    {rest.map((column, columnIndex) => {
                        const content = cellValue(column, row, index)
                        if (content == null || content === '') return null
                        // Untitled columns hold row actions: a row of their own.
                        if (!column.title) {
                            return (
                                <div key={String(column.key ?? columnIndex)} className="dp-flat-row-action">
                                    {content}
                                </div>
                            )
                        }
                        return (
                            <div key={String(column.key ?? column.dataIndex ?? columnIndex)} className="dp-flat-row-field">
                                <span className="dp-flat-row-label">{column.title}</span>
                                <span className="dp-flat-row-value">{content}</span>
                            </div>
                        )
                    })}
                </div>
            ))}
        </div>
    )
}

export default ResponsiveTable
