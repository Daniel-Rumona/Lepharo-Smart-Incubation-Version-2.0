import React from 'react'
import { Empty, Table, Typography } from 'antd'
import './pep-drawer.css'
import type { ColumnsType } from 'antd/es/table'

const { Text } = Typography

/**
 * An editing table on desktop; on phones, one stacked block per row with each
 * column's title above its control, the rows divided by a line rather than boxed. Both use the same column definitions.
 */
export function EditableRows<T extends { id: string }>({
    rows,
    columns,
    isMobile,
    emptyText,
    scrollX
}: {
    rows: T[]
    columns: ColumnsType<T>
    isMobile: boolean
    emptyText: string
    scrollX?: number
}) {
    if (!isMobile) {
        return (
            <Table<T>
                rowKey='id'
                size='small'
                pagination={false}
                dataSource={rows}
                scroll={scrollX ? { x: scrollX } : undefined}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} /> }}
                columns={columns}
            />
        )
    }

    if (!rows.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />

    return (
        <div className='editable-rows'>
            {rows.map((row, index) => (
                <div key={row.id} className='editable-row'>
                    {columns.map((column, columnIndex) => {
                        const render = (column as any).render as ((value: unknown, row: T, index: number) => React.ReactNode) | undefined
                        if (!render) return null
                        const content = render(undefined, row, index)
                        if (content === null || content === undefined) return null
                        // Untitled columns hold row actions (e.g. remove): a full row of their own.
                        if (!column.title) {
                            return (
                                <div key={String(column.key ?? columnIndex)} className='editable-row-actions'>
                                    {content}
                                </div>
                            )
                        }
                        return (
                            <div key={String(column.key ?? columnIndex)} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <Text type='secondary' style={{ fontSize: 12 }}>
                                    {column.title as React.ReactNode}
                                </Text>
                                <div style={{ minWidth: 0 }}>{content}</div>
                            </div>
                        )
                    })}
                </div>
            ))}
        </div>
    )
}
