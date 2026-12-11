import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import SignatureCanvas from 'react-signature-canvas'
import { Button } from 'antd'
import { UndoOutlined } from '@ant-design/icons'
import './witness.css'

export type WitnessSignaturePadHandle = {
    /** PNG data URL of the drawing, or null when nothing was drawn. */
    toDataUrl: () => string | null
    clear: () => void
}

/** A signature box that fills its container's width. */
export const WitnessSignaturePad = forwardRef<WitnessSignaturePadHandle, { onChange?: (hasInk: boolean) => void }>(
    ({ onChange }, ref) => {
        const canvasRef = useRef<SignatureCanvas>(null)
        const wrapRef = useRef<HTMLDivElement>(null)
        const [width, setWidth] = useState(480)

        useEffect(() => {
            const el = wrapRef.current
            if (!el) return
            const measure = () => setWidth(Math.max(240, Math.floor(el.clientWidth)))
            measure()
            const observer = new ResizeObserver(measure)
            observer.observe(el)
            return () => observer.disconnect()
        }, [])

        useImperativeHandle(ref, () => ({
            toDataUrl: () => {
                const c = canvasRef.current
                return c && !c.isEmpty() ? c.toDataURL('image/png') : null
            },
            clear: () => {
                canvasRef.current?.clear()
                onChange?.(false)
            }
        }))

        return (
            <div className='witness-pad'>
                <div ref={wrapRef} className='witness-pad-box'>
                    <SignatureCanvas
                        ref={canvasRef}
                        penColor='black'
                        // Redrawn at the new width, so a resize clears the box.
                        key={width}
                        canvasProps={{ width, height: 180, className: 'witness-pad-canvas', 'aria-label': 'Signature box' }}
                        onEnd={() => onChange?.(true)}
                    />
                    <span className='witness-pad-baseline' aria-hidden='true'>Sign above the line</span>
                </div>
                <Button
                    size='small'
                    type='text'
                    icon={<UndoOutlined />}
                    onClick={() => {
                        canvasRef.current?.clear()
                        onChange?.(false)
                    }}
                >
                    Clear
                </Button>
            </div>
        )
    }
)
WitnessSignaturePad.displayName = 'WitnessSignaturePad'
