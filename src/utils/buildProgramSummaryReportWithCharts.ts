// src/utils/buildConsolidatedMeProgramReport.ts
import dayjs from "dayjs"
import {
  collection,
  getDocs,
  getDoc,
  query,
  where,
  Timestamp,
  QueryConstraint,
  doc,
  DocumentData
} from "firebase/firestore"
import { db } from "@/firebase"
import type { MonthlyReportData, InterventionRow } from "@/utils/monthlyReportDocx"
import { buildMeProgramDeptCharts } from "@/utils/consolidatedReportCharts"
import { buildMonthlyInterventionTrackerRows } from "./buildMonthlyInterventionTrackerRows"
import { dedupeAssignments, reportEventDate } from "@/utils/reportGroupAssignments"
import { departmentHasRole, normalizeDepartmentRoles } from "@/services/departmentRoleLogic"

type BuildParams = {
  programId?: string | null
  reportTitleDepartmentName?: string

  period: {
    month: number
    year: number
    spanMonths?: number
  }

  scopeLabel?: string
  meta?: Partial<MonthlyReportData["meta"]>
}

type AssignedInterventionDoc = {
  id?: string

  programId?: string
  departmentId?: string

  beneficiaryName?: string
  participantId?: string
  participantEmail?: string
  interventionTitle?: string
  interventionId?: string

  status?: string
  assignmentStatus?: string
  assigneeAcceptanceStatus?: string
  participantAcceptanceStatus?: string
  assigneeCompletionStatus?: string
  participantCompletionStatus?: string

  movDocumentId?: string
  tracking?: { documentsUploaded?: Array<{ id?: string; label?: string; link?: string }> }
  progressUpdates?: Array<{ resources?: Array<{ id?: string; label?: string; link?: string; type?: string }> }>

  createdAt?: any
  updatedAt?: any
  completedAt?: any
  dueDate?: any
}

type ApplicationDoc = {
  interventions?: { required?: Array<{ departmentId?: string }> }
}

const norm = (s: any) => String(s ?? "").trim()
const low = (s: any) => norm(s).toLowerCase()

/** First non-empty line, cut to a short sentence: the report wants headlines, not the story. */
const headline = (value: unknown, max = 160) => {
  const line = norm(value).split(/\r?\n/).map(norm).find(Boolean) || ""
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

const toJsDate = (value: any): Date | null => {
  const date = value?.toDate?.() ? value.toDate() : value?.seconds ? new Date(value.seconds * 1000) : value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime()) ? date : null
}

/**
 * Success stories and events captured in the period, across every department
 * (department-submitted stories and SME-submitted ones), one line each.
 */
async function loadPeriodStories(params: {
  start: dayjs.Dayjs
  end: dayjs.Dayjs
  programId?: string | null
  departmentName: (id: unknown) => string
}): Promise<NonNullable<MonthlyReportData["successStories"]>> {
  const { start, end, programId, departmentName } = params
  const [departmentSnap, smeSnap] = await Promise.all([
    getDocs(collection(db, "successStories")),
    getDocs(query(collection(db, "smeFeedback"), where("type", "==", "success_story")))
  ])
  const inScope = (row: any) => {
    const created = toJsDate(row.createdAt)
    if (!created || created < start.toDate() || created > end.toDate()) return false
    // Same rule as the stories page: untagged stories show under every programme.
    return !programId || !norm(row.programId) || norm(row.programId) === norm(programId)
  }
  const rows = [
    ...departmentSnap.docs.map(d => ({ ...(d.data() as any), source: "Department" })),
    ...smeSnap.docs.map(d => ({ ...(d.data() as any), source: "SME" }))
  ].filter(inScope)

  return rows
    .map(row => {
      const isEvent = row.storyKind === "Event"
      const department = norm(row.departmentName) || departmentName(row.departmentId) || (row.source === "SME" ? "SME submitted" : "—")
      const attendance = isEvent && Number(row.attendeeCount) > 0
        ? `${row.attendeeCount} ${row.attendeeCountBasis === "invited" ? "invited" : "attended"}`
        : ""
      const outcome = isEvent
        ? headline(row.eventBenefits || row.summary)
        : headline(row.achievement || row.summary || row.message)
      return {
        title: norm(row.title) || norm(row.eventTitle) || (isEvent ? "Event" : "Success story"),
        kind: isEvent ? "Event" : "SMME story",
        department,
        subject: isEvent ? [norm(row.eventTitle) || "Lepharo event", attendance].filter(Boolean).join(" · ") : norm(row.smeName) || "—",
        date: dayjs(toJsDate(row.createdAt)!).format("D MMM YYYY"),
        sortKey: toJsDate(row.createdAt)!.getTime(),
        context: isEvent ? norm(row.eventTitle) : norm(row.smeName),
        intervention: norm(row.interventionTitle) || department,
        outcome: outcome || "—"
      }
    })
    .sort((a, b) => a.department.localeCompare(b.department) || a.sortKey - b.sortKey)
    .map(({ sortKey: _sortKey, ...story }) => story)
}

function periodRange(period: {
  month: number
  year: number
  spanMonths?: number
}) {
  const requestedSpan = Number(
    period.spanMonths ?? 1
  )

  const span =
    Number.isFinite(requestedSpan) &&
    requestedSpan > 0
      ? Math.floor(requestedSpan)
      : 1

  const start = dayjs(
    `${period.year}-${String(period.month).padStart(2, "0")}-01`
  ).startOf("month")

  const end = start
    .add(span - 1, "month")
    .endOf("month")

  return {
    start,
    end,
    span
  }
}

function monthLabel(d: dayjs.Dayjs) {
  return d.format("MMMM YYYY")
}
function formatPeriodLabel(start: dayjs.Dayjs, end: dayjs.Dayjs, span: number) {
  if (span <= 1) return monthLabel(start)
  return `${monthLabel(start)} – ${monthLabel(end)}`
}

const tsToDate = (v: any): Date | undefined => v?.toDate?.() ?? (v instanceof Date ? v : undefined)

// Dates may be Timestamps, plain {seconds} maps or ISO strings.
const anyToDate = (v: any): Date | undefined => {
  const ts = tsToDate(v)
  if (ts) return ts
  if (v && typeof v === "object" && Number.isFinite(v.seconds)) return new Date(v.seconds * 1000)
  if (typeof v === "string" && v.trim()) {
    const d = dayjs(v)
    return d.isValid() ? d.toDate() : undefined
  }
  return undefined
}

// The month an intervention belongs to: when it was completed, else when it is
// due, else when it was assigned. Never updatedAt: any edit (a sync function or
// a backfill touching every document) moves updatedAt to today, which pulled
// hundreds of old interventions into the current month.
// A record from a monthly cycle stays in its cycle's month (see reportEventDate).
function eventDate(ai: AssignedInterventionDoc): Date | undefined {
  return reportEventDate(ai as any)
}

function inPeriod(d: Date | undefined, start: dayjs.Dayjs, end: dayjs.Dayjs) {
  if (!d) return false
  const x = dayjs(d)
  // Plain isAfter/isBefore are exclusive, so isSame covers the boundary instants
  // instead of depending on the isSameOrAfter/isSameOrBefore dayjs plugin.
  return (x.isAfter(start) || x.isSame(start)) && (x.isBefore(end) || x.isSame(end))
}

function pickDateForRow(d: AssignedInterventionDoc) {
  const ts = eventDate(d)
  return ts ? dayjs(ts).format("YYYY-MM-DD") : ""
}

function hasEvidenceOrCompletion(d: AssignedInterventionDoc) {
  const statusCompleted = low(d.status) === "completed"

  const movOk = !!norm(d.movDocumentId)

  const docsUploadedOk =
    Array.isArray(d.tracking?.documentsUploaded) && d.tracking!.documentsUploaded!.length > 0

  const progressResourcesOk =
    Array.isArray(d.progressUpdates) &&
    d.progressUpdates.some(p => Array.isArray(p.resources) && p.resources.length > 0)

  const consultantCompleted = low(d.assigneeCompletionStatus) === "completed"
  const userConfirmed = low(d.participantCompletionStatus) === "confirmed"

  return (
    statusCompleted ||
    movOk ||
    docsUploadedOk ||
    progressResourcesOk ||
    consultantCompleted ||
    userConfirmed
  )
}

function assignedStuckReason(ai: AssignedInterventionDoc) {
  const c = low(ai.assigneeAcceptanceStatus) || "pending"
  const u = low(ai.participantAcceptanceStatus) || "pending"

  if (c === "declined" || c === "rejected") return "Consultant declined the assignment"
  if (u === "declined" || u === "rejected") return "SME declined the assignment"

  const smeAccepted = u === "accepted"

  if (!smeAccepted) return "Awaiting SME acceptance"

  return "Assigned, but status not moved to In Progress"
}

async function fetchProgramName(programId?: string | null) {
  if (!programId) return undefined
  try {
    const snap = await getDoc(doc(db, "programs", programId))
    if (!snap.exists()) return undefined
    const data = snap.data() as any
    return norm(data?.name) || norm(data?.programName) || norm(data?.title) || undefined
  } catch {
    return undefined
  }
}

/** Used when building a report across every program, to label each one. */
async function fetchProgramNames(programIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  await Promise.all(
    programIds.map(async programId => {
      const name = await fetchProgramName(programId)
      if (name) out.set(programId, name)
    })
  )
  return out
}

const sumMap = (m: Map<string, number>) => Array.from(m.values()).reduce((a, b) => a + b, 0)

export async function buildConsolidatedMeProgramReport(
  params: BuildParams
): Promise<MonthlyReportData> {
  const {
    programId,
    reportTitleDepartmentName = "Consolidated Report",
    period,
    scopeLabel,
    meta
  } = params

  const { start, end, span } = periodRange(period)
  const periodLabel = formatPeriodLabel(start, end, span)

  // -----------------------------
  // Departments (id -> display name)
  // -----------------------------
  const depSnap = await getDocs(
    query(
      collection(db, "departments"),
      where("interventionsDepartment", "==", true)
    )
  )
  const departments = depSnap.docs.map(d => {
    const x = d.data() as DocumentData
    return { id: d.id, name: String(x.name ?? x.title ?? "") }
  })


  // Names come from every department, matched by id, so work recorded against a
  // department that isn't flagged as an interventions department (e.g. Training
  // Academy, ROM) still shows under its own name. Older application plans saved
  // only the department's name, with no departmentId; those are counted apart
  // rather than matched on name text.
  const allDepSnap = await getDocs(collection(db, "departments"))
  const depNameById = new Map<string, string>()
  allDepSnap.docs.forEach(d => {
    const x = d.data() as DocumentData
    const n = norm(x.name ?? x.title)
    if (n) depNameById.set(d.id, n)
  })
  const deptNameFromId = (departmentId?: string) =>
    norm(departmentId)
      ? depNameById.get(norm(departmentId)) || "Unknown department"
      : "No department recorded"

  // M&E (the department holding the "monitoring" role, and its sub-departments)
  // reviews the work rather than delivering it, so it stays out of the workload.
  const rolesSnap = await getDoc(doc(db, "systemSettings", "departmentRoles")).catch(() => null)
  const departmentRoles = normalizeDepartmentRoles(rolesSnap?.data?.())
  const departmentList = allDepSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
  const isMonitoringDept = (departmentId?: string) =>
    !!norm(departmentId) && departmentHasRole(norm(departmentId), "monitoring", departmentRoles, departmentList)

  // -----------------------------
  // Required (from applications)
  // -----------------------------
  const appFilters: any[] = []
  if (programId) appFilters.push(where("programId", "==", programId))
  const appSnap = await getDocs(query(collection(db, "applications"), ...appFilters))

  const requiredByDept = new Map<string, number>()
  appSnap.docs.forEach(d => {
    const x = d.data() as ApplicationDoc
    const req = Array.isArray(x?.interventions?.required) ? x.interventions!.required! : []
    for (const r of req) {
      const dept = deptNameFromId(r.departmentId)
      requiredByDept.set(dept, (requiredByDept.get(dept) || 0) + 1)
    }
  })


  // -----------------------------
  // Assigned interventions
  // -----------------------------
  const base: QueryConstraint[] = programId ? [where("programId", "==", programId)] : []

  const aiSnap = await getDocs(query(collection(db, "assignedInterventions"), ...base))
  // Duplicate copies (same SME, intervention and cycle) count once.
  const allAssigned: AssignedInterventionDoc[] = dedupeAssignments(
    aiSnap.docs.map(d => ({
      id: d.id,
      ...(d.data() as any)
    }))
  )


  const assignedInPeriod = allAssigned.filter(ai => inPeriod(eventDate(ai), start, end))

  // -----------------------------
  // Delivery by department (totals, not a row-by-row listing)
  // -----------------------------
  const deptCounts = new Map<string, number>()
  assignedInPeriod.forEach(ai => {
    const dept = deptNameFromId(ai.departmentId)
    deptCounts.set(dept, (deptCounts.get(dept) || 0) + 1)
  })
  const interventionsByDepartment = Array.from(deptCounts.entries())
    .map(([department, count]) => ({ department, count }))
    .sort((a, b) => b.count - a.count)

  // MOVs the departments captured (a MOV document on the intervention), which
  // the MOV tracker sets against those they sent to M&E in a pack.
  const capturedCounts = new Map<string, number>()
  assignedInPeriod.forEach(ai => {
    if (!norm(ai.movDocumentId)) return
    const dept = deptNameFromId(ai.departmentId)
    capturedCounts.set(dept, (capturedCounts.get(dept) || 0) + 1)
  })
  const movsCapturedByDepartment = Array.from(capturedCounts.entries()).map(([department, count]) => ({ department, count }))

  // -----------------------------
  // Consolidated MOV packs touching this period.
  // Every pack that exists was, by construction, submitted (its approvals array
  // starts with an hod_submission entry when the HOD first creates it) -- "validated"
  // is the subset M&E has since signed off, mirroring hasApprovalStep() in the MOV
  // pages (src/components/dashboards/rom/romDashboard.tsx, src/routes/operations/movs).
  // -----------------------------
  const movBase: QueryConstraint[] = programId ? [where("programId", "==", programId)] : []
  const movSnap = await getDocs(query(collection(db, "consolidatedMOVs"), ...movBase))

  const periodMonthKeys = new Set<string>()
  for (let cursor = start.startOf("month"); cursor.valueOf() <= end.valueOf(); cursor = cursor.add(1, "month")) {
    periodMonthKeys.add(cursor.format("YYYY-MM"))
  }

  const movPacksInPeriod = movSnap.docs
    .map(d => d.data() as any)
    .filter(pack => {
      const monthKey = norm(pack.month)
      if (monthKey) return periodMonthKeys.has(monthKey)
      // Older packs may not carry a month string; fall back to their own date range.
      const from = pack.range?.from?.toDate?.() || pack.range?.from
      return from ? inPeriod(from, start, end) : false
    })

  const hasMovApprovalStep = (pack: any, step: string) =>
    Array.isArray(pack.approvals) &&
    pack.approvals.some((a: any) => low(a?.step) === step)

  const isMovPackValidated = (pack: any) =>
    hasMovApprovalStep(pack, "validation") ||
    hasMovApprovalStep(pack, "me_validation") ||
    hasMovApprovalStep(pack, "me_signature")

  // A pack bundles several individual MOVs (one per intervention); validation
  // applies to the whole pack, so an item counts as validated when its pack does.
  const movItemCount = (pack: any) => {
    const total = Number(pack.totalItems)
    if (Number.isFinite(total) && total > 0) return total
    return Array.isArray(pack.interventions) ? pack.interventions.length : 0
  }

  const validatedMovPacks = movPacksInPeriod.filter(isMovPackValidated)

  const movStats = {
    submitted: movPacksInPeriod.length,
    validated: validatedMovPacks.length,
    items: movPacksInPeriod.reduce((sum, pack) => sum + movItemCount(pack), 0),
    itemsValidated: validatedMovPacks.reduce((sum, pack) => sum + movItemCount(pack), 0)
  }

  const rejectedExamples = allAssigned
    .filter(ai => !inPeriod(eventDate(ai), start, end))
    .slice(0, 10)
    .map(ai => ({
      id: ai.id,
      status: ai.assignmentStatus,
      eventDate: eventDate(ai)?.toISOString?.() ?? null,
      createdAt: tsToDate(ai.createdAt)?.toISOString?.() ?? null,
      updatedAt: tsToDate(ai.updatedAt)?.toISOString?.() ?? null,
      completedAt: tsToDate(ai.completedAt)?.toISOString?.() ?? null
    }))

  // -----------------------------
  // Aggregations
  // -----------------------------
  const completedByDept = new Map<string, number>()
  const workloadAssignedByDept = new Map<string, number>()
  const workloadInProgressByDept = new Map<string, number>()
  const workloadCompletedByDept = new Map<string, number>()
  const assignedReasonsAgg = new Map<string, number>()

  const statusDist: Record<string, number> = {}

  assignedInPeriod.forEach(ai => {
    const dept = deptNameFromId(ai.departmentId)

    const stRaw = String(ai.assignmentStatus || "unknown").toLowerCase().trim()
    statusDist[stRaw] = (statusDist[stRaw] || 0) + 1

    if (hasEvidenceOrCompletion(ai)) {
      completedByDept.set(dept, (completedByDept.get(dept) || 0) + 1)
    }

    if (isMonitoringDept(ai.departmentId)) return

    if (stRaw === "assigned") {
      workloadAssignedByDept.set(dept, (workloadAssignedByDept.get(dept) || 0) + 1)
      const r = assignedStuckReason(ai)
      assignedReasonsAgg.set(r, (assignedReasonsAgg.get(r) || 0) + 1)
    } else if (stRaw === "in-progress" || stRaw === "in progress") {
      workloadInProgressByDept.set(dept, (workloadInProgressByDept.get(dept) || 0) + 1)
    } else if (stRaw === "completed") {
      workloadCompletedByDept.set(dept, (workloadCompletedByDept.get(dept) || 0) + 1)
    }
  })

  // Departments list for charts/tables
  const deptNames = Array.from(
    new Set([
      ...requiredByDept.keys(),
      ...workloadAssignedByDept.keys(),
      ...workloadInProgressByDept.keys(),
      ...workloadCompletedByDept.keys(),
      ...departments.map(d => d.name).filter(Boolean)
    ])
  )

  // Points passed to charts util (required/completed/pending)
const points = deptNames.map(dept => {
    const required = requiredByDept.get(dept) || 0
    const completed = completedByDept.get(dept) || 0
    const pending = Math.max(0, required - completed)

    return {
      dept,
      required,
      completed,
      pending,

      // workload for selected period
      assigned: workloadAssignedByDept.get(dept) || 0,
      inProgress: workloadInProgressByDept.get(dept) || 0,
      completedPeriod: workloadCompletedByDept.get(dept) || 0
    }
  })

  // Completion status for the period: of the interventions in this period, how
  // many are backed by evidence or confirmed complete, and how many are not yet.
  const overallCompleted = assignedInPeriod.filter(hasEvidenceOrCompletion).length
  const overallPending = assignedInPeriod.length - overallCompleted
  const overallRequired = assignedInPeriod.length

  // SMEs (by participantId) reached in the period, and those with at least one
  // intervention backed by evidence.
  const smesReached = new Set(assignedInPeriod.map(ai => norm(ai.participantId)).filter(Boolean))
  const smesServiced = new Set(
    assignedInPeriod.filter(hasEvidenceOrCompletion).map(ai => norm(ai.participantId)).filter(Boolean)
  )


  // -----------------------------
  // Programmes represented in this period, when the report spans all of them
  // (programId is unset). Report-player-only for now: the DOCX export still
  // requires a specific program, so a single-program report never needs this.
  // -----------------------------
  let programsBreakdown: Array<{ programId: string; programName: string; count: number }> | undefined
  let programName: string | undefined

  if (programId) {
    programName = await fetchProgramName(programId)
  } else {
    const programIdCounts = new Map<string, number>()
    assignedInPeriod.forEach(ai => {
      const pid = norm(ai.programId)
      if (!pid) return
      programIdCounts.set(pid, (programIdCounts.get(pid) || 0) + 1)
    })
    const programNamesById = await fetchProgramNames(Array.from(programIdCounts.keys()))
    programsBreakdown = Array.from(programIdCounts.entries())
      .map(([pid, count]) => ({
        programId: pid,
        programName: programNamesById.get(pid) || "Unnamed Program",
        count
      }))
      .sort((a, b) => b.count - a.count)
    programName = programsBreakdown.length === 1 ? programsBreakdown[0].programName : "All Programmes"
  }

  // Tables
// 1) Build applicationsByParticipantId
const applicationsByParticipantId = new Map<string, any>()
appSnap.docs.forEach(d => {
  const x = d.data() as any
  const pid = String(x.participantId || "").trim()
  if (!pid) return
  applicationsByParticipantId.set(pid, {
    participantId: pid,
    stage: x.stage || x.applicationStage || x.status || "—",
    beneficiaryName: x.businessName || x.beneficiaryName || ""
  })
})

// 2) Fetch participants for the participantIds we actually need
const participantIds = Array.from(
  new Set(assignedInPeriod.map(ai => String(ai.participantId || "").trim()).filter(Boolean))
)

const participantsByParticipantId = new Map<string, any>()

if (participantIds.length) {
  const participantDocs = await Promise.all(
    participantIds.map(async participantId => {
      try {
        const snap = await getDoc(
          doc(db, "participants", participantId)
        )

        if (!snap.exists()) return null

        return {
          id: snap.id,
          ...(snap.data() as any)
        }
      } catch (error) {
        console.warn(
          `Could not load participant ${participantId}`,
          error
        )

        return null
      }
    })
  )

  participantDocs
    .filter((participant): participant is Record<string, any> =>
      Boolean(participant)
    )
    .forEach(participant => {
      const pid = String(
        participant.participantId ||
        participant.id ||
        ""
      ).trim()

      if (!pid) return

      participantsByParticipantId.set(pid, {
        id: pid,
        participantId: pid,
        beneficiaryName: participant.beneficiaryName || participant.businessName,
        email: participant.email,
        phone:
          participant.phone ||
          participant.phoneNumber,
        sector: participant.sector
      })
    })
}

// 3) Build SME-grouped rows
const interventionsThisMonth = await buildMonthlyInterventionTrackerRows({
    assigned: assignedInPeriod.map(ai => ({
      participantId: ai.participantId,
      beneficiaryName: ai.beneficiaryName,
      participantEmail: ai.participantEmail,
      departmentId: ai.departmentId,
      interventionTitle: ai.interventionTitle,
      createdAt: ai.createdAt,
      updatedAt: ai.updatedAt,
      completedAt: ai.completedAt,
      movAttached: hasEvidenceOrCompletion(ai)
    })),
    deptNameFromId,
    applicationsByParticipantId,
    participantsByParticipantId
  })

  // The SME is identified by participantId; the name copied onto the
  // assignment is only a fallback (many older assignments carry none).
  const smeNameFor = (ai: AssignedInterventionDoc) => {
    const pid = norm(ai.participantId)
    return (
      norm(participantsByParticipantId.get(pid)?.beneficiaryName) ||
      norm(applicationsByParticipantId.get(pid)?.beneficiaryName) ||
      norm(ai.beneficiaryName) ||
      "Unknown SMME"
    )
  }



  const reasonRows = Array.from(assignedReasonsAgg.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => ({ reason, count }))

  const engagementsWithoutMOV: InterventionRow[] = assignedInPeriod
    .filter(ai => !hasEvidenceOrCompletion(ai))
    .map(ai => {
      const dept = deptNameFromId(ai.departmentId)
      const title = norm(ai.interventionTitle) || "Unknown Intervention"
      const st = low(ai.assignmentStatus)
      const reason =
        st === "assigned" ? assignedStuckReason(ai) : "Work not yet closed"
      return {
        smmeName: smeNameFor(ai),
        contact: norm(ai.participantEmail) || "—",
        stage: reason,
        sector: "—",
        intervention: `${dept} — ${title}`,
        movAttached: false,
        date: pickDateForRow(ai) || undefined
      }
    })
    // Keep each SME's rows together, oldest first.
    .sort((a, b) =>
      a.smmeName.localeCompare(b.smmeName) || String(a.date || "").localeCompare(String(b.date || ""))
    )

  const charts = await buildMeProgramDeptCharts({
    periodLabel,
    programName: programName || "Program",
    points,
    overall: { required: overallRequired, completed: overallCompleted, pending: overallPending },
    workload: {
      byDept: deptNames.map(dept => ({
        dept,
        assigned: workloadAssignedByDept.get(dept) || 0,
        inProgress: workloadInProgressByDept.get(dept) || 0,
        completed: workloadCompletedByDept.get(dept) || 0
      }))
    }
  } as any)

  // A missing stories section must not stop the rest of the report.
  let successStories: MonthlyReportData["successStories"] = []
  try {
    successStories = await loadPeriodStories({
      start,
      end,
      programId,
      departmentName: id => depNameById.get(norm(id)) || ""
    })
  } catch (error) {
    console.error("[report] could not load success stories", error)
  }

  return {
    meta: {
      departmentName: reportTitleDepartmentName,
      periodLabel,
      scopeLabel,
      programId: programId || undefined,
      name: programName,
      ...(meta || {})
    },

    executiveSummary:
      `This consolidated report summarises activity for ${programName || "the selected program"} ` +
      `for ${periodLabel}: interventions completed and outstanding, department workload, ` +
      `the SMEs reached and the MOV evidence submitted to M&E.`,

    charts,

    beneficiaryStats: {
      // Interventions in the period, with and without evidence.
      totalAssigned: assignedInPeriod.length,
      servicedThisMonth: overallCompleted,
      notServiced: engagementsWithoutMOV.length,
      smesReached: smesReached.size,
      smesServiced: smesServiced.size,
      notServicedReasons: reasonRows.length ? reasonRows : undefined
    },

    movStats,
    interventionsByDepartment,
    movsCapturedByDepartment,
    programsBreakdown,

    interventionsThisMonth,
    engagementsWithoutMOV,

    successStories,

    conclusion:
      "Focus on moving Assigned items forward and ensure evidence is uploaded or completion is confirmed once work is done."
  }
}
