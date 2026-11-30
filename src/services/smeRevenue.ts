// SME revenue from QuantNow (the external finance system), matched to this
// app's participants. Shared by the finance dashboard and department reports.

import axios from 'axios'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '@/firebase'
import { loginToQuantNow } from '@/lib/quantNowAuth'

export const QUANTNOW_API = 'https://quantnow-sa1e.onrender.com'
const FINANCE_SESSION_KEY = 'qx_finance_session'

export type RevenueMonth = { month: string; label: string; revenue: number }

export type SmeRevenueEntry = {
    name: string
    email: string
    /** QuantNow's all-time revenue figure. */
    revenue: number
    growth: 'growing' | 'flat' | 'declining' | 'unknown'
    /** The last 12 months. */
    months: RevenueMonth[]
}

export const normaliseMonthlyFinance = (rows: any[]): RevenueMonth[] => {
    if (!Array.isArray(rows)) return []
    return rows.map(row => ({
        month: String(row.month || row.monthLabel || row.month_label || ''),
        label: String(row.monthLabel || row.month_label || row.month || ''),
        revenue: Number(row.revenue || 0)
    }))
}

type Participant = {
    id: string
    beneficiaryName?: string
    participantName?: string
    companyName?: string
    businessName?: string
    email?: string
    [key: string]: any
}

const companyName = (company: any) => String(company.name || company.company || company.companyName || 'Unknown')
const companyEmail = (company: any) => String(company.email || '')

const programIdsOf = (participant: Participant) => {
    const values = [
        participant.programId,
        participant.activeProgramId,
        participant.programmeId,
        participant.program?.id,
        participant.program?.programId,
        ...(Array.isArray(participant.programIds) ? participant.programIds : []),
        ...(Array.isArray(participant.programs)
            ? participant.programs.map((p: any) => (typeof p === 'string' ? p : p?.id || p?.programId))
            : [])
    ]
    return new Set(values.map(v => String(v || '').trim()).filter(Boolean))
}

const isSameIdentity = (client: { name?: string; email?: string }, participant: Participant) => {
    const clientEmail = String(client.email || '').trim().toLowerCase()
    const participantEmail = String(participant.email || '').trim().toLowerCase()
    if (clientEmail && participantEmail && clientEmail === participantEmail) return true
    const clientName = String(client.name || '').trim().toLowerCase()
    const names = [participant.beneficiaryName, participant.participantName, participant.companyName, participant.businessName]
        .filter(Boolean)
        .map(n => String(n).trim().toLowerCase())
    return Boolean(clientName && names.includes(clientName))
}

/** A QuantNow admin token: the cached session, else a fresh sign-in through the backend. */
export const getFinanceToken = async () => {
    if (typeof window !== 'undefined') {
        const raw = window.localStorage.getItem(FINANCE_SESSION_KEY)
        if (raw) {
            try {
                const stored = JSON.parse(raw)
                if (stored?.token && (!stored.expiresAt || stored.expiresAt > Date.now())) return stored.token as string
            } catch {
                window.localStorage.removeItem(FINANCE_SESSION_KEY)
            }
        }
        const legacyToken = window.sessionStorage.getItem('qx_token')
        if (legacyToken) return legacyToken
    }
    const { token, user } = await loginToQuantNow()
    if (typeof window !== 'undefined') {
        window.localStorage.setItem(
            FINANCE_SESSION_KEY,
            JSON.stringify({ token, user, email: user?.email, savedAt: Date.now(), expiresAt: Date.now() + 8 * 60 * 60 * 1000 })
        )
    }
    return token as string
}

/**
 * QuantNow companies belonging to the programme's participants (every company
 * when no programme), with each one's revenue and last 12 months. Throws when
 * QuantNow can't be reached; one company failing only leaves that one out.
 */
export async function loadQuantNowRevenue(programId?: string | null): Promise<{ clients: number; entries: SmeRevenueEntry[] }> {
    const token = await getFinanceToken()
    const [participantsSnap, membershipsResponse] = await Promise.all([
        getDocs(collection(db, 'participants')),
        axios.get(`${QUANTNOW_API}/admin/all-memberships`, { headers: { Authorization: `Bearer ${token}` } })
    ])
    const participants = participantsSnap.docs
        .map(item => ({ id: item.id, ...item.data() }) as Participant)
        .filter(p => !programId || programIdsOf(p).has(programId))
    const companies: any[] = Array.isArray(membershipsResponse.data?.companies) ? membershipsResponse.data.companies : []
    const scoped = programId
        ? companies.filter(c => participants.some(p => isSameIdentity({ name: companyName(c), email: companyEmail(c) }, p)))
        : companies

    const results = await Promise.allSettled(
        scoped.map(async (company): Promise<SmeRevenueEntry> => {
            const email = companyEmail(company)
            const name = companyName(company)
            if (!email) return { name, email, revenue: 0, growth: 'unknown', months: [] }
            const [revenueResult, monthlyResult] = await Promise.allSettled([
                axios.get(`${QUANTNOW_API}/api/stats/public/revenue`, { params: { email } }),
                axios.get(`${QUANTNOW_API}/api/stats/public/revenue-monthly`, { params: { email, months: 12 } })
            ])
            const revenue = revenueResult.status === 'fulfilled' ? Number(revenueResult.value.data?.value || 0) : 0
            const months =
                monthlyResult.status === 'fulfilled'
                    ? normaliseMonthlyFinance(monthlyResult.value.data?.months || monthlyResult.value.data || [])
                    : []
            const current = Number(months[months.length - 1]?.revenue || 0)
            const previous = Number(months[months.length - 2]?.revenue || 0)
            const growth = current > previous ? 'growing' : current < previous ? 'declining' : 'flat'
            return { name, email, revenue, growth, months }
        })
    )
    return {
        clients: scoped.length,
        entries: results.filter((r): r is PromiseFulfilledResult<SmeRevenueEntry> => r.status === 'fulfilled').map(r => r.value)
    }
}
