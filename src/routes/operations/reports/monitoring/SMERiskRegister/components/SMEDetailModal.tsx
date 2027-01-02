import { Drawer, Modal } from 'antd'

import useIsMobile from '@/hooks/useIsMobile'
import SMEDetailPanel, { type SMEDetailPanelProps } from './SMEDetailPanel'

type Props = SMEDetailPanelProps & {
    open: boolean
    onClose: () => void
}

/**
 * The detail panel for screens too narrow for the register's two panels:
 * a full-screen sheet with a back bar on phones, a modal on tablets.
 */
export default function SMEDetailModal({ open, onClose, ...panelProps }: Props) {
    const isMobile = useIsMobile()
    const visible = open && Boolean(panelProps.row)

    if (isMobile) {
        return (
            <Drawer
                className="ws-drawer rr-drawer"
                open={visible}
                onClose={onClose}
                placement="right"
                width="100%"
                title={null}
                closable={false}
            >
                <SMEDetailPanel {...panelProps} onBack={onClose} />
            </Drawer>
        )
    }

    return (
        <Modal
            open={visible}
            onCancel={onClose}
            footer={null}
            width={1080}
            centered
            title={null}
            styles={{ body: { paddingTop: 4 } }}
        >
            <SMEDetailPanel {...panelProps} headerInsetRight={28} />
        </Modal>
    )
}
