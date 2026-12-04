export type GroupableAssignment = Record<string, unknown>;

export type ReportAssignmentRollup<T extends GroupableAssignment> = {
  key: string;
  record: T;
  members: T[];
  status: "assigned" | "in-progress" | "completed" | "declined" | "unknown";
  isGroup: boolean;
};

export const getReportGroupKey = (record: GroupableAssignment): string | null => {
  const value = record.groupAssignmentId || record.groupId || record.groupKey;
  const key = String(value || "").trim();
  return key || null;
};

/**
 * Mirrors Shared Allocated's group lifecycle: a group is completed only when
 * every member is completed. A partially completed group remains In Progress.
 */
export const rollupReportAssignments = <T extends GroupableAssignment>(
  rows: T[],
  getStatus: (record: T) => ReportAssignmentRollup<T>["status"]
): ReportAssignmentRollup<T>[] => {
  const groups = new Map<string, T[]>();
  const singles: ReportAssignmentRollup<T>[] = [];

  rows.forEach((record, index) => {
    const groupKey = getReportGroupKey(record);
    if (!groupKey) {
      singles.push({
        key: String(record.id || `assignment:${index}`),
        record,
        members: [record],
        status: getStatus(record),
        isGroup: false,
      });
      return;
    }
    const members = groups.get(groupKey) || [];
    members.push(record);
    groups.set(groupKey, members);
  });

  const grouped = Array.from(groups.entries()).map(([key, members]) => {
    const statuses = members.map(getStatus);
    const status: ReportAssignmentRollup<T>["status"] = statuses.every((value) => value === "completed")
      ? "completed"
      : statuses.every((value) => value === "declined")
        ? "declined"
        : statuses.some((value) => value === "in-progress" || value === "completed")
          ? "in-progress"
          : statuses.some((value) => value === "assigned")
            ? "assigned"
            : "unknown";

    return { key: `group:${key}`, record: members[0], members, status, isGroup: true };
  });

  return [...grouped, ...singles];
};

/**
 * Duplicate intervention records: the same SME, intervention (and
 * sub-intervention), department and cycle saved more than once. In October
 * 2026 one Wellness workshop for 56 SMEs had 149 records (2–3 per SME, the
 * extras left "assigned"), which tripled the department's count. Reports count
 * each one once, keeping the most advanced copy: completed, then in progress,
 * then the most recently completed or created. Only recurring records with a
 * cycleKey are compared; as-needed and one-off work can repeat legitimately.
 */
const val = (v: unknown) => String(v ?? "").trim();

const progressRank = (r: GroupableAssignment) => {
  const done =
    val(r.assignmentStatus).toLowerCase() === "completed" ||
    val(r.status).toLowerCase() === "completed" ||
    val(r.assigneeCompletionStatus).toLowerCase() === "completed" ||
    Number((r as any).computedProgress ?? (r as any).progress ?? 0) >= 100 ||
    !!r.completedAt;
  if (done) return 3;
  const s = val(r.assignmentStatus).toLowerCase();
  if (s === "in-progress" || s === "in_progress") return 2;
  return s === "declined" ? 0 : 1;
};

const timeOf = (v: any): number => {
  if (!v) return 0;
  if (typeof v?.toDate === "function") return v.toDate().getTime();
  if (v instanceof Date) return v.getTime();
  if (typeof v === "object" && Number.isFinite(v.seconds)) return v.seconds * 1000;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
};

/** Recurring assignments (monthly workshops, monthly check-ins) run in cycles; one-off and as-needed ones do not. */
export const isRecurringAssignment = (r: GroupableAssignment) =>
  (r as any).recurring === true ||
  val(r.assignmentMode).toLowerCase() === "recurring" ||
  val(r.scheduleMode).toLowerCase() === "recurring";

export const duplicateKey = (r: GroupableAssignment): string | null => {
  // Only recurring cycles collide: an as-needed intervention can genuinely be
  // delivered to the same SME twice in a month.
  if (!isRecurringAssignment(r)) return null;
  const cycle = val(r.cycleKey);
  const participant = val(r.participantId);
  const intervention = val(r.interventionId);
  if (!cycle || !participant || !intervention) return null;
  return [val(r.programId), val(r.departmentId), participant, intervention, val(r.subInterventionId), cycle].join("|");
};

export const dedupeAssignments = <T extends GroupableAssignment>(rows: T[]): T[] => {
  const best = new Map<string, T>();
  const out: T[] = [];
  rows.forEach((r) => {
    const key = duplicateKey(r);
    if (!key) {
      out.push(r);
      return;
    }
    const cur = best.get(key);
    if (
      !cur ||
      progressRank(r) > progressRank(cur) ||
      (progressRank(r) === progressRank(cur) &&
        Math.max(timeOf(r.completedAt), timeOf(r.createdAt)) > Math.max(timeOf(cur.completedAt), timeOf(cur.createdAt)))
    )
      best.set(key, r);
  });
  return [...out, ...best.values()];
};

/**
 * The date that places an intervention in a reporting period.
 *
 * A recurring record from a monthly cycle (cycleKey "YYYY-MM") belongs to that cycle's
 * month even when it was closed later: October's Wellness workshop had 56
 * SMEs, 19 of them completed in November or December. Within its month it
 * dates by completion, else due date, else the 1st.
 *
 * Other records: completed, else due, else assigned. Never updatedAt, which
 * bulk edits move to today.
 */
export const reportEventDate = (r: GroupableAssignment): Date | undefined => {
  const at = (v: unknown) => {
    const t = timeOf(v);
    return t ? new Date(t) : undefined;
  };
  const monthOf = (d?: Date) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` : "");
  const completed = at(r.completedAt);
  const due = at(r.dueDate);
  const created = at(r.createdAt);
  const cycle = val(r.cycleKey);
  if (isRecurringAssignment(r) && /^\d{4}-\d{2}$/.test(cycle)) {
    if (completed && monthOf(completed) === cycle) return completed;
    if (due && monthOf(due) === cycle) return due;
    const [y, m] = cycle.split("-").map(Number);
    return new Date(y, m - 1, 1, 12);
  }
  return completed || due || created;
};
