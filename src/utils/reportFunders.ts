// Funders shown in M&E report footers.
//
// A programme's funder is its `assignedFunder` (or funder.name / funderName),
// and its logo follows the MOV documents' convention: funderLogoUrl, then
// funder.logoUrl, then the programme logo. Logos are trimmed of their white
// margins and downscaled so they sit cleanly in a footer strip.

import { doc, getDoc } from 'firebase/firestore'
import { db } from '@/firebase'
import type { ReportFunder } from '@/lib/reportTemplates'

const MAX_SIDE = 480

const text = (...values: unknown[]) =>
    values.map(v => (typeof v === 'string' ? v.trim() : '')).find(Boolean) || ''

const loadImage = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image()
        img.onload = () => resolve(img)
        img.onerror = reject
        img.src = src
    })

/** Fetches a logo and returns it as a PNG cropped to its visible content. */
export const trimmedLogo = async (url: string): Promise<ReportFunder['logo']> => {
    try {
        const res = await fetch(url)
        if (!res.ok) return null
        const objectUrl = URL.createObjectURL(await res.blob())
        try {
            const img = await loadImage(objectUrl)
            const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
            const w = Math.max(1, Math.round(img.naturalWidth * scale))
            const h = Math.max(1, Math.round(img.naturalHeight * scale))
            const canvas = document.createElement('canvas')
            canvas.width = w
            canvas.height = h
            const ctx = canvas.getContext('2d')
            if (!ctx) return null
            ctx.drawImage(img, 0, 0, w, h)

            // Bounding box of pixels that are neither transparent nor near-white.
            const px = ctx.getImageData(0, 0, w, h).data
            let top = h, left = w, right = -1, bottom = -1
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    const i = (y * w + x) * 4
                    const visible = px[i + 3] > 24 && (px[i] < 240 || px[i + 1] < 240 || px[i + 2] < 240)
                    if (!visible) continue
                    if (x < left) left = x
                    if (x > right) right = x
                    if (y < top) top = y
                    if (y > bottom) bottom = y
                }
            }
            if (right < 0) return null
            const pad = Math.round(Math.max(right - left, bottom - top) * 0.02)
            left = Math.max(0, left - pad)
            top = Math.max(0, top - pad)
            right = Math.min(w - 1, right + pad)
            bottom = Math.min(h - 1, bottom + pad)

            const cw = right - left + 1
            const ch = bottom - top + 1
            const out = document.createElement('canvas')
            out.width = cw
            out.height = ch
            const octx = out.getContext('2d')
            if (!octx) return null
            octx.drawImage(canvas, left, top, cw, ch, 0, 0, cw, ch)
            return { dataUrl: out.toDataURL('image/png'), width: cw, height: ch }
        } finally {
            URL.revokeObjectURL(objectUrl)
        }
    } catch {
        return null
    }
}

/**
 * The funders of the given programmes, in order, one entry per funder
 * (programmes sharing a funder name appear once). Programmes without a
 * funder are skipped; a funder without a logo is listed by name.
 */
export const loadReportFunders = async (programIds: Array<string | null | undefined>): Promise<ReportFunder[]> => {
    const ids = Array.from(new Set(programIds.map(id => String(id || '').trim()).filter(Boolean)))
    const rows = await Promise.all(
        ids.map(async id => {
            try {
                const snap = await getDoc(doc(db, 'programs', id))
                const data = (snap.data() || {}) as any
                const name = text(data.assignedFunder, data.funder?.name, data.funderName)
                if (!name) return null
                const logoUrl = text(data.funderLogoUrl, data.funder?.logoUrl, data.logoUrl, data.funderLogo)
                return { name, logoUrl }
            } catch {
                return null
            }
        })
    )

    const seen = new Set<string>()
    const unique = rows.filter((r): r is { name: string; logoUrl: string } => {
        if (!r) return false
        const key = r.name.toLowerCase()
        if (seen.has(key)) return false
        seen.add(key)
        return true
    })
    return Promise.all(
        unique.map(async r => ({ name: r.name, logo: r.logoUrl ? await trimmedLogo(r.logoUrl) : null }))
    )
}
