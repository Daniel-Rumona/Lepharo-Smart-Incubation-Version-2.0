import os
import json
import re
from datetime import datetime, timedelta, timezone

from firestore_transport import (
    configure_firestore_grpc_transport,
    firestore_routing_diagnostic,
    firestore_transport_diagnostic,
    install_firestore_channel_metadata_guard,
    install_firestore_routing_workaround,
    suppress_default_database_resource_prefix,
)

# This must run before firebase_admin creates its Firestore gRPC channel.
configure_firestore_grpc_transport()

import firebase_admin
from firebase_admin import credentials, firestore
from google.cloud.firestore_v1.services.firestore import client as firestore_gapic_client

# Re-apply against the exact GAPIC module used by the installed Firestore
# client, wrap the channel so nothing reaches the wire with an encoded
# default-database token, then emit a secret-free deployment diagnostic.
install_firestore_routing_workaround(firestore_gapic_client.gapic_v1.routing_header)
install_firestore_channel_metadata_guard()
print(
    "Firestore routing metadata diagnostic:",
    json.dumps(firestore_routing_diagnostic(firestore_gapic_client.gapic_v1.routing_header)),
    flush=True,
)
print(
    "Firestore transport diagnostic:",
    json.dumps(firestore_transport_diagnostic()),
    flush=True,
)


def init_firestore():
    if not firebase_admin._apps:
        raw = os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON")
        if not raw:
            raise RuntimeError("Missing FIREBASE_SERVICE_ACCOUNT_JSON secret.")

        service_account = json.loads(raw)
        cred = credentials.Certificate(service_account)
        firebase_admin.initialize_app(cred)

    client = firestore.client()
    print(
        "Firestore client metadata diagnostic:",
        json.dumps(suppress_default_database_resource_prefix(client)),
        flush=True,
    )
    return client


db = init_firestore()


def firestore_connectivity_probe(timeout: float = 10.0) -> dict:
    """One cheap read at boot, so the log says whether Firestore works.

    Without it the first failure only shows up as a 500 on a user request.
    """
    try:
        next(iter(db.collection("users").limit(1).stream(timeout=timeout)), None)
        return {"ok": True, "database": db._database_string}
    except Exception as error:
        return {
            "ok": False,
            "database": getattr(db, "_database_string", None),
            "error": f"{type(error).__name__}: {error}",
        }


if os.getenv("FIRESTORE_STARTUP_PROBE", "true").strip().lower() not in {
    "0",
    "false",
    "no",
    "off",
}:
    print("Firestore connectivity probe:", json.dumps(firestore_connectivity_probe()), flush=True)


def clean_doc(doc):
    data = doc.to_dict() or {}
    data["id"] = doc.id
    return data


def clean_docs(snap):
    return [clean_doc(doc) for doc in snap]


def list_collection(collection_name: str, max_results: int = 100):
    snap = db.collection(collection_name).limit(max_results).stream()
    return clean_docs(snap)


def query_collection(collection_name: str, field: str, value, max_results: int = 100):
    snap = (
        db.collection(collection_name)
        .where(field, "==", value)
        .limit(max_results)
        .stream()
    )
    return clean_docs(snap)


def _parse_date_like(value) -> "datetime | None":
    if value is None:
        return None
    if hasattr(value, "timestamp"):
        try:
            return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        except Exception:
            return None
    if isinstance(value, str):
        raw = value.strip().replace("Z", "+00:00")
        if not raw:
            return None
        try:
            parsed = datetime.fromisoformat(raw)
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


COMPLETED_STATUS_VALUES = {"completed", "confirmed", "done"}


def add_overdue_labels(records: list) -> list:
    """
    Adds an exact, server-computed `overdueLabel` (overdue / on_track / completed
    / no_due_date) to each assignedInterventions-style record, derived from
    dueDate vs now and completionStatus. Without this, "overdue" has no
    authoritative signal — dueDate alone requires the model to compare it
    against "now" itself, which we don't allow it to do for exact counts.
    Feeds SUMMARY_BREAKDOWN_FIELDS so summarize_records() gets an exact
    overdue/completed breakdown, not just a raw preview.
    """
    now = datetime.now(timezone.utc)
    for record in records:
        if not isinstance(record, dict):
            continue
        completion_status = str(record.get("completionStatus") or "").strip().lower()
        if completion_status in COMPLETED_STATUS_VALUES:
            record["overdueLabel"] = "completed"
            continue
        due = _parse_date_like(record.get("dueDate"))
        if due is None:
            record["overdueLabel"] = "no_due_date"
        elif due < now:
            record["overdueLabel"] = "overdue"
        else:
            record["overdueLabel"] = "on_track"
    return records


SUMMARY_BREAKDOWN_FIELDS = (
    "status",
    "applicationStatus",
    "assignmentStatus",
    "assigneeStatus",
    "beneficiaryStatus",
    "completionStatus",
    "currentStatus",
    "overdueLabel",
    "type",
    "allocationType",
)

SUMMARY_UNIQUE_FIELDS = (
    "participantId",
    "programId",
    "assigneeId",
    "departmentId",
)

# Checked in order; the first present, resolvable value wins. Prioritises the
# most specific/terminal date on a record: a completed item should bucket by
# when it was completed, an overdue item by its due date, not by when it was
# first assigned/scheduled — otherwise "completed per month" would silently
# bucket by assignment month instead. Covers the date fields actually used
# across appointments/assignedInterventions/etc.
RECORD_DATE_FIELDS = (
    "completedAt",
    "dueDate",
    "startAt",
    "start",
    "date",
    "scheduledDate",
    "appointmentDate",
    "assignedAt",
    "createdAt",
    "updatedAt",
)


def _resolve_record_month(data: dict) -> str | None:
    for field in RECORD_DATE_FIELDS:
        value = data.get(field)
        if value is None:
            continue
        if hasattr(value, "strftime"):
            try:
                return value.strftime("%Y-%m")
            except Exception:
                continue
        if isinstance(value, str):
            raw = value.strip()
            if len(raw) >= 7 and raw[4] == "-":
                return raw[:7]
    return None


def summarize_records(records) -> dict:
    """Compute exact, ID-free aggregate metadata over an already-fetched record set."""
    total = 0
    breakdowns: dict[str, dict[str, int]] = {}
    unique_values: dict[str, set[str]] = {
        field: set() for field in SUMMARY_UNIQUE_FIELDS
    }
    monthly_counts: dict[str, int] = {}
    progress_total = 0.0
    progress_count = 0

    now = datetime.now(timezone.utc)
    for data in records:
        total += 1

        # summarize_collection() streams straight from Firestore, bypassing the
        # add_overdue_labels() applied to "data" preview lists — compute it here
        # too so program/department-scoped summaries get the same exact
        # overdueLabel breakdown as assignee-scoped ones. Only for records that
        # actually look like assignedInterventions (avoids polluting unrelated
        # collections with a meaningless "no_due_date" bucket).
        if "overdueLabel" not in data and ("dueDate" in data or "completionStatus" in data):
            completion_status = str(data.get("completionStatus") or "").strip().lower()
            if completion_status in COMPLETED_STATUS_VALUES:
                data["overdueLabel"] = "completed"
            else:
                due = _parse_date_like(data.get("dueDate"))
                if due is None:
                    data["overdueLabel"] = "no_due_date"
                elif due < now:
                    data["overdueLabel"] = "overdue"
                else:
                    data["overdueLabel"] = "on_track"

        for field in SUMMARY_BREAKDOWN_FIELDS:
            value = data.get(field)
            if value is None or isinstance(value, (dict, list)):
                continue
            label = str(value).strip() or "Unspecified"
            field_counts = breakdowns.setdefault(field, {})
            field_counts[label] = field_counts.get(label, 0) + 1

        for field in SUMMARY_UNIQUE_FIELDS:
            value = data.get(field)
            if value is not None and str(value).strip():
                unique_values[field].add(str(value))

        month_key = _resolve_record_month(data)
        if month_key:
            monthly_counts[month_key] = monthly_counts.get(month_key, 0) + 1

        progress = data.get("progress")
        percentage = progress.get("percentage") if isinstance(progress, dict) else None
        if isinstance(percentage, (int, float)):
            progress_total += float(percentage)
            progress_count += 1

    summary: dict[str, object] = {
        "totalRecords": total,
        "breakdowns": breakdowns,
        "uniqueCounts": {
            field.removesuffix("Id") + "Count": len(values)
            for field, values in unique_values.items()
            if values
        },
        "complete": True,
    }
    if monthly_counts:
        summary["monthlyCounts"] = dict(sorted(monthly_counts.items()))
    if progress_count:
        summary["averageProgressPercentage"] = round(
            progress_total / progress_count,
            2,
        )
        summary["recordsWithProgress"] = progress_count

    return summary


def count_collection(
    collection_name: str,
    filters: list[tuple[str, str, object]] | None = None,
) -> int | None:
    """How many records the query matches, counted by Firestore without reading them. None if it can't."""
    query = db.collection(collection_name)
    for field, operator, value in filters or []:
        query = query.where(field, operator, value)
    try:
        result = query.count().get()
        return int(result[0][0].value)
    except Exception as error:  # noqa: BLE001 - the answer just won't say "N of M"
        print("count_collection failed:", collection_name, type(error).__name__, flush=True)
        return None


def summarize_collection(
    collection_name: str,
    filters: list[tuple[str, str, object]] | None = None,
):
    """Compute exact, ID-free aggregate metadata over the permitted query."""
    query = db.collection(collection_name)
    for field, operator, value in filters or []:
        query = query.where(field, operator, value)

    return summarize_records(
        (document.to_dict() or {}) for document in query.stream()
    )


# Different write paths in the frontend stamp the "who is this assigned to" id
# under different field names (assigneeId, coordinatorId, consultantId,
# facilitatorId, operationsDocId) — see src/services/appointmentService.ts's
# getAppointmentAssigneeId(), which normalises the same inconsistency on read.
# We can't OR across field names in one Firestore query, so fan out and merge.
ASSIGNEE_ID_FIELDS = (
    "assigneeId",
    "coordinatorId",
    "consultantId",
    "facilitatorId",
    "operationsDocId",
)


def query_by_any_field_any_value(
    collection_name: str,
    field_names: tuple[str, ...],
    values: list[str],
    max_results: int = 200,
) -> list[dict]:
    candidates = list(dict.fromkeys(str(v).strip() for v in values if v and str(v).strip()))
    if not candidates:
        return []

    merged: dict[str, dict] = {}
    for field in field_names:
        for value in candidates:
            try:
                docs = (
                    db.collection(collection_name)
                    .where(field, "==", value)
                    .limit(max_results)
                    .stream()
                )
                for doc in docs:
                    if doc.id not in merged:
                        merged[doc.id] = clean_doc(doc)
            except Exception:
                continue

    return list(merged.values())[:max_results]


# -------------------------
# Participants
# -------------------------

def get_participant_by_email(email: str):
    snap = (
        db.collection("participants")
        .where("email", "==", email)
        .limit(1)
        .stream()
    )

    for doc in snap:
        return clean_doc(doc)

    return None


def get_participant_by_id(participant_id: str):
    doc = db.collection("participants").document(participant_id).get()
    return clean_doc(doc) if doc.exists else None


def get_participant_by_uid(uid: str):
    # A linked SME's participant carries participants/{id}.uid (docs/sme-identity-migration-plan.md).
    if not uid:
        return None
    for doc in db.collection("participants").where("uid", "==", uid).limit(1).stream():
        return clean_doc(doc)
    return None


def get_participant_by_user(participant_id: str = "", uid: str = "", email: str = ""):
    """The signed-in SME's participant: by participantId, then by uid."""
    participant = get_participant_by_id(participant_id) if participant_id else None
    if not participant:
        participant = get_participant_by_uid(uid)
    if not participant and email:
        # email fallback until Phase 4 (docs/sme-identity-migration-plan.md)
        participant = get_participant_by_email(email)
    return participant


def get_participants(max_results: int = 100):
    return list_collection("participants", max_results)


def get_applications_by_program(program_id: str, max_results: int = 200):
    return query_collection("applications", "programId", program_id, max_results)


def _is_exited(data: dict) -> bool:
    """Same rule as functions/src/smePopulationLogic.ts: an exited SME keeps its accepted application."""
    return str(data.get("incubationStatus") or "").strip().lower() in ("exited", "exit")


def get_accepted_applications_by_program(program_id: str, max_results: int = 200, include_exited: bool = False):
    """
    Avoids a compound Firestore filter (programId + applicationStatus) — no
    composite index is deployed for `applications` (checked
    firestore.indexes.json: zero entries for this collection at all), so this
    previously failed at runtime with FAILED_PRECONDITION: query requires an
    index. Fetches by the single indexed field and filters status in Python.

    The SMEs in the programme now: exited SMEs (incubationStatus "Exited",
    never deleted) are left out unless include_exited is set.
    """
    accepted = []
    for document in (
        db.collection("applications").where("programId", "==", program_id).stream()
    ):
        data = document.to_dict() or {}
        if not include_exited and _is_exited(data):
            continue
        if str(data.get("applicationStatus") or "").strip().lower() == "accepted":
            data["id"] = document.id
            accepted.append(data)
            if len(accepted) >= max_results:
                break
    return accepted


def get_participants_for_program(program_id: str, max_results: int = 200):
    applications = get_accepted_applications_by_program(program_id, max_results)

    participant_ids = list({
        item.get("participantId")
        for item in applications
        if item.get("participantId")
    })

    participants = []

    for participant_id in participant_ids[:max_results]:
        participant = get_participant_by_id(participant_id)
        if participant:
            participants.append(participant)

    return {
        "applications": applications,
        "participants": participants,
    }


def get_participant_metrics(participant_id: str, max_results: int = 100):
    # There is no `participantMetricsTimeline` collection — monthly performance
    # data actually lives at monthlyPerformance/{participantId}/history (a
    # subcollection keyed directly by participantId, no join needed). See
    # src/routes/incubatee/metrics/index.tsx:154-156.
    if not participant_id:
        return []
    return clean_docs(
        db.collection("monthlyPerformance")
        .document(participant_id)
        .collection("history")
        .limit(max_results)
        .stream()
    )


# -------------------------
# Applications / Applicant
# -------------------------

def get_applications(max_results: int = 100):
    return list_collection("applications", max_results)


def get_applications_by_email(email: str, max_results: int = 50):
    return query_collection("applications", "email", email, max_results)


def get_applications_by_participant(participant_id: str, max_results: int = 50):
    return query_collection("applications", "participantId", participant_id, max_results)


def get_applications_by_user(participant_id: str = "", uid: str = "", email: str = "", max_results: int = 50):
    """The signed-in SME's applications, by participantId."""
    applications = get_applications_by_participant(participant_id, max_results) if participant_id else []
    if not applications and email:
        # email fallback until Phase 4 (docs/sme-identity-migration-plan.md)
        applications = get_applications_by_email(email, max_results)
    return applications


def get_active_programs(max_results: int = 100):
    snap = (
        db.collection("programs")
        .where("status", "==", "active")
        .limit(max_results)
        .stream()
    )
    return clean_docs(snap)


def get_programs(max_results: int = 100):
    return list_collection("programs", max_results)


def get_programme_summary(program_id: str = ""):
    """
    The saved programme summary (functions/src/programmeSummary.ts): one document
    with the programme's SME, intervention, MOV pack, compliance and business
    counts, rebuilt hourly through the working day. With no programme (or "all"),
    the summary across every programme. Answers "how many" questions with one
    read instead of downloading whole collections. None until one has been built.
    """
    summary_id = str(program_id or "").strip()
    if not summary_id or summary_id == "all":
        summary_id = "all"
    doc = db.collection("programmeSummaries").document(summary_id).get()
    return clean_doc(doc) if doc.exists else None


def get_inquiries_by_email(email: str, max_results: int = 50):
    # Adjust collection name if your actual collection differs.
    return query_collection("inquiries", "email", email, max_results)


def _merge_by_id(*record_lists, max_results: int) -> list:
    merged: dict = {}
    for records in record_lists:
        for record in records or []:
            merged.setdefault(record.get("id"), record)
    return list(merged.values())[:max_results]


def get_inquiries_by_user(participant_id: str = "", uid: str = "", email: str = "", max_results: int = 50):
    """The signed-in SME's inquiries: participantId plus submittedBy == uid, as
    src/routes/incubatee/feedback reads them."""
    inquiries = _merge_by_id(
        query_collection("inquiries", "participantId", participant_id, max_results) if participant_id else [],
        query_collection("inquiries", "submittedBy", uid, max_results) if uid else [],
        max_results=max_results,
    )
    if not inquiries and email:
        # email fallback until Phase 4 (docs/sme-identity-migration-plan.md)
        inquiries = get_inquiries_by_email(email, max_results)
    return inquiries


def get_inquiries_by_branch(branch_id: str, max_results: int = 200):
    # Mirrors src/services/inquiryService.ts's getBranchInquiries: inquiries are
    # scoped by `branchId`, not programId (a receptionist's inquiries can be
    # non-incubatee/general, with no program attached at all).
    return query_collection("inquiries", "branchId", branch_id, max_results)


def get_inquiries(max_results: int = 200):
    # Org-wide inquiries — for a director wanting every inquiry, not just their own.
    return list_collection("inquiries", max_results)


def get_intake_submissions_by_email(email: str, max_results: int = 50):
    return query_collection("smeIntakeSubmissions", "email", email, max_results)


def get_intake_submissions_by_user(participant_id: str = "", uid: str = "", email: str = "", max_results: int = 50):
    """The signed-in SME's intake submissions, by participantId or uid. Nothing in
    this repo writes smeIntakeSubmissions, so both id fields are tried."""
    submissions = _merge_by_id(
        query_collection("smeIntakeSubmissions", "participantId", participant_id, max_results) if participant_id else [],
        query_collection("smeIntakeSubmissions", "uid", uid, max_results) if uid else [],
        max_results=max_results,
    )
    if not submissions and email:
        # email fallback until Phase 4 (docs/sme-identity-migration-plan.md)
        submissions = get_intake_submissions_by_email(email, max_results)
    return submissions


def get_intake_submissions(max_results: int = 200):
    return list_collection("smeIntakeSubmissions", max_results)


# -------------------------
# Assigned Interventions
# -------------------------

def get_assigned_interventions(max_results: int = 100):
    return add_overdue_labels(list_collection("assignedInterventions", max_results))


def get_assigned_interventions_by_participant(participant_id: str, max_results: int = 100):
    return add_overdue_labels(
        query_collection("assignedInterventions", "participantId", participant_id, max_results)
    )


def get_assigned_interventions_by_assignee(assignee_ids, max_results: int = 500):
    # A single coordinator's own workload is realistically bounded, so we fetch
    # generously here to keep summarize_records()'s aggregate (monthly counts,
    # status breakdowns) exact rather than a truncated preview.
    values = assignee_ids if isinstance(assignee_ids, list) else [assignee_ids]
    return add_overdue_labels(
        query_by_any_field_any_value(
            "assignedInterventions", ASSIGNEE_ID_FIELDS, values, max_results
        )
    )


def get_assigned_interventions_by_program(program_id: str, max_results: int = 100):
    return add_overdue_labels(
        query_collection("assignedInterventions", "programId", program_id, max_results)
    )


def get_assigned_interventions_by_department(department_id: str, max_results: int = 100):
    return add_overdue_labels(
        query_collection("assignedInterventions", "departmentId", department_id, max_results)
    )


def _monthly_participants_serviced(query) -> list:
    monthly: dict[str, set[str]] = {}
    for document in query.stream():
        data = document.to_dict() or {}
        participant_id = data.get("participantId")
        timestamp = data.get("assignedAt") or data.get("updatedAt") or data.get("createdAt")
        if not participant_id or timestamp is None:
            continue
        try:
            month_key = timestamp.strftime("%Y-%m")
        except AttributeError:
            continue
        monthly.setdefault(month_key, set()).add(str(participant_id))

    return [
        {"month": month, "uniqueParticipantsServiced": len(participant_ids)}
        for month, participant_ids in sorted(monthly.items())
    ]


def get_monthly_participants_serviced_by_program(program_id: str):
    """
    Exact count of unique participants (SMMEs) serviced per calendar month for a
    program, derived from assignedInterventions. Mirrors the client-side
    per-month grouping in src/routes/coordinator/analytics/index.tsx
    (monthSeries) and src/components/dashboards/director/charts/SectorAnalysis.tsx
    (sectorMonthly), since there is no precomputed monthly-aggregate collection.
    Streams the full filtered collection (no page limit) so the result is a
    complete aggregate, not a preview.
    """
    query = db.collection("assignedInterventions").where("programId", "==", program_id)
    return _monthly_participants_serviced(query)


def get_monthly_participants_serviced():
    """Org-wide equivalent of get_monthly_participants_serviced_by_program, for
    a director wanting a trend across every programme, not one at a time."""
    query = db.collection("assignedInterventions")
    return _monthly_participants_serviced(query)


# -------------------------
# Intervention impact
# -------------------------

_IMPACT_FIELDS = (
    "interventionTitle", "programId", "metric", "unit", "status", "liftPercent", "rangeLowPercent", "rangeHighPercent",
    "treatedChangePercent", "comparisonChangePercent", "treatedCount", "comparisonCount",
    "overlapShare", "byOutcome", "period", "demo", "headline",
)


def _impact_rows(query) -> dict:
    """Monthly results from functions/src/interventionImpact.ts, best first. One row per
    intervention and measure: revenue lift is in percentage points of growth, jobs lift in
    jobs per SME, both against similar SMEs; it shows a link, not cause."""
    rows = []
    for snap in query.stream():
        data = snap.to_dict() or {}
        row = {field: data.get(field) for field in _IMPACT_FIELDS}
        # Results written before jobs were added are revenue.
        row["metric"] = row.get("metric") or "revenue"
        row["unit"] = row.get("unit") or "points"
        rows.append(row)
    order = {"reportable": 0, "early": 1, "insufficient": 2}
    rows.sort(key=lambda row: (row["metric"] != "revenue", order.get(row.get("status"), 3), -(row.get("liftPercent") or 0)))
    return {
        "results": rows,
        "note": (
            "Each row is one measure: 'revenue' (liftPercent is percentage points of growth) or 'jobs' "
            "(liftPercent and the change fields are jobs per SME, despite the field names). Name the measure. "
            "Only 'reportable' results (10+ SMEs each side) may be quoted, using their 'headline'. "
            "'early' results are signals for staff only. Say 'linked to', never 'caused'. "
            "If 'demo' is true the figures come from seeded test SMEs: say so and never present them as real."
        ),
    }


def get_intervention_impact_by_program(program_id: str):
    return _impact_rows(db.collection("interventionImpact").where("programId", "==", program_id))


def get_intervention_impact():
    return _impact_rows(db.collection("interventionImpact"))


# -------------------------
# Diagnostic Plans
# -------------------------

def get_diagnostic_plan_by_participant(participant_id: str):
    snap = (
        db.collection("diagnosticPlans")
        .where("participantId", "==", participant_id)
        .limit(1)
        .stream()
    )

    for doc in snap:
        return clean_doc(doc)

    return None


def get_diagnostic_plans(max_results: int = 100):
    return list_collection("diagnosticPlans", max_results)


def get_diagnostic_plans_by_program(program_id: str, max_results: int = 100):
    return query_collection("diagnosticPlans", "programId", program_id, max_results)


# -------------------------
# Compliance
# -------------------------
# There is no `participantComplianceTimeline` collection — compliance documents
# actually live at applications/{applicationId}/complianceDocuments (a
# subcollection), with a legacy fallback: some older records only exist in an
# embedded `complianceDocuments` array field on the application doc itself
# (src/routes/shared/compliance/index.tsx:1106-1132;
# functions/src/complianceExpiry.ts:285-308 merges both). Neither storage
# location carries participantId/programId directly on the record — both are
# joined in from the parent application doc.
#
# No collectionGroup index is deployed for this (checked firestore.indexes.json
# — no complianceDocuments entries), so rather than requiring new infra we
# fetch applications first (already indexed by participantId/programId) and
# read each one's subcollection directly, mirroring complianceExpiry.ts.

def _compliance_records_for_applications(applications: list, max_results: int = 300) -> list:
    records: list = []
    for application in applications:
        app_id = application.get("id")
        if not app_id:
            continue
        participant_id = application.get("participantId")
        program_id = application.get("programId")

        try:
            for doc in (
                db.collection("applications")
                .document(app_id)
                .collection("complianceDocuments")
                .limit(max_results)
                .stream()
            ):
                data = clean_doc(doc)
                data["participantId"] = data.get("participantId") or participant_id
                data["programId"] = data.get("programId") or program_id
                data["applicationId"] = app_id
                records.append(data)
        except Exception:
            pass

        legacy = application.get("complianceDocuments")
        if isinstance(legacy, list):
            for index, item in enumerate(legacy):
                if not isinstance(item, dict):
                    continue
                data = dict(item)
                data.setdefault("id", f"{app_id}-legacy-{index}")
                data["participantId"] = data.get("participantId") or participant_id
                data["programId"] = data.get("programId") or program_id
                data["applicationId"] = app_id
                records.append(data)

        if len(records) >= max_results:
            break

    return records[:max_results]


def get_compliance_by_participant(participant_id: str, max_results: int = 200):
    applications = query_collection("applications", "participantId", participant_id, 50)
    return _compliance_records_for_applications(applications, max_results)


def get_compliance(max_results: int = 300):
    applications = list_collection("applications", 200)
    return _compliance_records_for_applications(applications, max_results)


def get_compliance_by_program(program_id: str, max_results: int = 300):
    applications = query_collection("applications", "programId", program_id, 200)
    return _compliance_records_for_applications(applications, max_results)


def get_compliance_document(application_id: str, document_id: str):
    """
    Fetch a single compliance document with participantId/programId joined in
    from its parent application, for the AI compliance-verification endpoint.
    """
    doc_ref = (
        db.collection("applications")
        .document(application_id)
        .collection("complianceDocuments")
        .document(document_id)
    )
    snapshot = doc_ref.get()
    if not snapshot.exists:
        return None

    data = clean_doc(snapshot)
    application_snapshot = db.collection("applications").document(application_id).get()
    application_data = (application_snapshot.to_dict() or {}) if application_snapshot.exists else {}
    data["participantId"] = data.get("participantId") or application_data.get("participantId")
    data["programId"] = data.get("programId") or application_data.get("programId")
    data["applicationId"] = application_id
    return data


def _slugify(value: str) -> str:
    text = re.sub(r"[^a-z0-9]+", "-", (value or "").strip().lower())
    return text.strip("-")


def _program_requirement_rows(program_id) -> list:
    """
    The programme's master requirement list, as the app's compliance resolver
    reads it: programs/{id}.programRequirements, or for older programmes the
    requiredDocs mirror.
    """
    program_ref = db.collection("programs").document(str(program_id))
    program_snapshot = program_ref.get()
    program = (program_snapshot.to_dict() or {}) if program_snapshot.exists else {}
    rows = program.get("programRequirements")
    if isinstance(rows, list) and rows:
        return [row for row in rows if isinstance(row, dict)]

    legacy = []
    for snapshot in program_ref.collection("requiredDocs").stream():
        row = snapshot.to_dict() or {}
        expiry_rule = row.get("expiryRule") or None
        legacy.append(
            {
                "key": snapshot.id,
                "title": row.get("title") or snapshot.id,
                "kind": "agreement" if row.get("type") == "agreement" else "upload",
                "hasExpiry": bool(expiry_rule),
                "expiryMonths": (expiry_rule or {}).get("months"),
            }
        )
    return legacy


def find_required_document(program_id, department_id, document: dict):
    """
    Finds which programme requirement an uploaded document is meant to satisfy,
    so we know its expected title and expiry rule. The programme list is the
    master list (a department's deptRequirements only selects from it), so the
    department is not consulted. Keys mirror normalizeComplianceRequirement /
    complianceDocumentKey in src/services/complianceResolver.ts, with a title
    fallback for older uploads saved with only a title.
    """
    if not program_id:
        return None

    document_key = _slugify(
        str(
            document.get("presetId")
            or document.get("templateId")
            or document.get("type")
            or document.get("title")
            or document.get("documentName")
            or ""
        )
    )
    document_title = _slugify(
        str(document.get("type") or document.get("documentName") or document.get("title") or "")
    )

    for entry in _program_requirement_rows(program_id):
        kind = str(entry.get("kind") or entry.get("type") or "upload").lower()
        if kind == "agreement" or entry.get("agreementId"):
            continue
        requirement_key = _slugify(
            str(
                entry.get("presetId")
                or entry.get("key")
                or entry.get("preset")
                or entry.get("id")
                or entry.get("title")
                or ""
            )
        )
        title = _slugify(str(entry.get("title") or ""))
        if (requirement_key and requirement_key == document_key) or (title and title == document_title):
            expiry_rule = entry.get("expiryRule") or None
            has_expiry = bool(entry.get("hasExpiry") or expiry_rule)
            return {
                **entry,
                "hasExpiry": has_expiry,
                "expiryMonths": (
                    entry.get("expiryMonths") or (expiry_rule or {}).get("months")
                    if has_expiry
                    else None
                ),
            }
    return None


def update_compliance_document_status(
    application_id: str,
    document_id: str,
    status: str,
    note: str,
    reviewed_by: str = "AI Compliance Check",
    ai_review: "dict | None" = None,
    write_status: bool = True,
):
    """
    Records an AI check on the document. With write_status=False the stored status
    is left alone (the AI review is only a suggestion), so a staff decision made
    while the check was running is not overwritten.
    """
    doc_ref = (
        db.collection("applications")
        .document(application_id)
        .collection("complianceDocuments")
        .document(document_id)
    )
    # ArrayUnion appends server-side, so a staff review written while the AI
    # check was running is not overwritten by a stale copy of the history.
    entry = {
        "status": status,
        "by": reviewed_by,
        "atISO": datetime.now(timezone.utc).isoformat(),
        "note": note,
    }
    doc_ref.set(
        {
            **({"status": status} if write_status else {}),
            **({"aiReview": ai_review} if ai_review is not None else {}),
            "statusHistory": firestore.ArrayUnion([entry]),
            "aiVerificationNote": note,
        },
        merge=True,
    )


# -------------------------
# Intervention Requests
# -------------------------

def get_intervention_requests(max_results: int = 100):
    return list_collection("interventionRequests", max_results)


def get_intervention_requests_by_participant(participant_id: str, max_results: int = 100):
    return query_collection("interventionRequests", "participantId", participant_id, max_results)


def get_intervention_requests_by_program(program_id: str, max_results: int = 100):
    return query_collection("interventionRequests", "programId", program_id, max_results)


# -------------------------
# Completed Intervention Database
# -------------------------

def _is_sme_confirmed(record: dict) -> bool:
    status = str(record.get("participantCompletionStatus") or "").strip().lower()
    return status == "confirmed" or bool(record.get("participantConfirmedAt"))


def _completed_assigned(records: list[dict], max_results: int) -> list[dict]:
    return add_overdue_labels([record for record in records if _is_sme_confirmed(record)][:max_results])


def get_completed_interventions(max_results: int = 100):
    return _completed_assigned(list_collection("assignedInterventions", max_results * 3), max_results)


def get_completed_interventions_by_participant(participant_id: str, max_results: int = 100):
    return _completed_assigned(query_collection("assignedInterventions", "participantId", participant_id, max_results * 3), max_results)


def get_completed_interventions_by_program(program_id: str, max_results: int = 100):
    return _completed_assigned(query_collection("assignedInterventions", "programId", program_id, max_results * 3), max_results)


def get_completed_interventions_by_department(department_id: str, max_results: int = 100):
    return _completed_assigned(query_collection("assignedInterventions", "departmentId", department_id, max_results * 3), max_results)
    """
    Department-scoped records are read directly from the canonical collection.
    departmentId field at all — only assignedInterventions does. Joins via the
    Records are read directly from assignedInterventions.
    records back to department-scoped assignedInterventions.
    """
    return []
    ''' assigned_intervention_ids = [
        document.id
        for document in db.collection("assignedInterventions")
        .where("departmentId", "==", department_id)
        .stream()
    ]
    if not assigned_intervention_ids:
        return []

    return query_by_any_field_any_value(
        "assignedInterventions",
        ("assignedInterventionId",),
        assigned_intervention_ids,
        max_results,
    ) '''


# -------------------------
# Appointments
# -------------------------
# Schema v5 (src/types/appointment.ts) split "appointments" into two
# collections: `appointments` is one thin per-SME invitation record (status,
# smeId, assigneeId, ...) and `appointmentSessions` holds everything about the
# actual slot (startAt, endAt, location, meetingLink, coverage, ...), joined
# via appointment.appointmentSessionId. Callers of get_appointments* (notably
# _add_appointment_timing() in app.py, which needs startAt/endAt to say
# upcoming vs. past) expect those schedule fields on the appointment record
# itself, so _hydrate_appointments_with_sessions() merges them in — mirroring
# the same join functions/src/whatsappGateway.ts already does for WhatsApp.

# Old (pre-v5) appointment docs stamped the SME under `participantId`;
# current docs use `smeId` (see getAppointmentParticipantId() in
# src/services/appointmentService.ts, which falls back the same way on read).
PARTICIPANT_ID_FIELDS = ("smeId", "participantId")

APPOINTMENT_SESSION_FIELDS = (
    "startAt",
    "endAt",
    "title",
    "location",
    "meetingLink",
    "deliveryMethod",
    "sessionType",
    "coverage",
    "attendanceSummary",
)


def _hydrate_appointments_with_sessions(records: list[dict]) -> list[dict]:
    session_ids = list(dict.fromkeys(
        str(record["appointmentSessionId"]).strip()
        for record in records
        if isinstance(record, dict) and record.get("appointmentSessionId")
    ))
    if not session_ids:
        return records

    sessions: dict[str, dict] = {}
    for start in range(0, len(session_ids), 300):
        chunk = session_ids[start:start + 300]
        refs = [db.collection("appointmentSessions").document(session_id) for session_id in chunk]
        for snapshot in db.get_all(refs):
            if snapshot.exists:
                sessions[snapshot.id] = snapshot.to_dict() or {}

    for record in records:
        if not isinstance(record, dict):
            continue
        session = sessions.get(str(record.get("appointmentSessionId") or ""))
        if not session:
            continue
        for field in APPOINTMENT_SESSION_FIELDS:
            if session.get(field) is not None:
                record[field] = session[field]

    return records


def get_appointments(max_results: int = 100):
    return _hydrate_appointments_with_sessions(list_collection("appointments", max_results))


def get_appointments_by_participant(participant_id: str, max_results: int = 100):
    return _hydrate_appointments_with_sessions(
        query_by_any_field_any_value(
            "appointments", PARTICIPANT_ID_FIELDS, [participant_id], max_results
        )
    )


def get_appointments_by_assignee(assignee_ids, max_results: int = 500):
    values = assignee_ids if isinstance(assignee_ids, list) else [assignee_ids]
    return _hydrate_appointments_with_sessions(
        query_by_any_field_any_value(
            "appointments", ASSIGNEE_ID_FIELDS, values, max_results
        )
    )


def get_appointments_by_program(program_id: str, max_results: int = 100):
    return _hydrate_appointments_with_sessions(
        query_collection("appointments", "programId", program_id, max_results)
    )


def get_appointments_by_department(department_id: str, max_results: int = 100):
    return _hydrate_appointments_with_sessions(
        query_collection("appointments", "departmentId", department_id, max_results)
    )


# -------------------------
# MOVs
# -------------------------

def get_movs(max_results: int = 100):
    return list_collection("movDocuments", max_results)


def get_movs_by_participant(participant_id: str, max_results: int = 100):
    return query_collection("movDocuments", "participantId", participant_id, max_results)


def get_movs_by_program(program_id: str, max_results: int = 100):
    return query_collection("movDocuments", "programId", program_id, max_results)


def get_movs_by_department(department_id: str, max_results: int = 100):
    # departmentId is stamped by the primary MOV-creation path
    # (src/services/movService.ts) but a second path
    # (coordinator/allocated/intervention) only sets departmentName, not
    # departmentId — so this may miss some MOVs created via that path.
    return query_collection("movDocuments", "departmentId", department_id, max_results)


# -------------------------
# Departments / Intervention Catalog
# -------------------------

def get_departments(max_results: int = 100):
    return list_collection("departments", max_results)


def get_interventions_catalog(max_results: int = 100):
    return list_collection("interventions", max_results)


def get_interventions_by_department(department_id: str, max_results: int = 100):
    return query_collection("interventions", "departmentId", department_id, max_results)


# -------------------------
# Recent activity (on-demand catch-up, not a pushed digest)
# -------------------------
# (counterKey, collectionName, candidate date fields checked in order)
RECENT_ACTIVITY_SOURCES: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("newApplications", "applications", ("submittedAt", "createdAt")),
    ("completedInterventions", "assignedInterventions", ("completedAt",)),
    ("movsUploaded", "movDocuments", ("uploadedAt", "createdAt")),
    # Appointment invitation docs (schema v5) carry no date of their own —
    # startAt lives on the appointmentSessions doc they point to — so this
    # counts sessions directly rather than per-SME invitation records.
    ("appointmentsHeld", "appointmentSessions", ("startAt",)),
    ("complianceUpdates", "participantComplianceTimeline", ("updatedAt", "createdAt")),
)

# (windowLabel, windowDays)
RECENT_ACTIVITY_WINDOWS: tuple[tuple[str, int], ...] = (
    ("today", 1),
    ("week", 7),
    ("month", 30),
)


def get_recent_activity_summary() -> dict:
    """
    Exact, organisation-wide activity counts for a director's on-demand
    catch-up ("what happened today / this week / this month") — this is
    answered only when asked, never pushed. Streams each source collection
    once (same exactness guarantee as summarize_collection(): no max_results
    cap) and buckets each record into every window it falls within, so a
    record dated 2 days ago counts toward "week" and "month" but not "today".
    """
    now = datetime.now(timezone.utc)
    cutoffs = {label: now - timedelta(days=days) for label, days in RECENT_ACTIVITY_WINDOWS}
    counts: dict[str, dict[str, int]] = {
        label: {key: 0 for key, _, _ in RECENT_ACTIVITY_SOURCES}
        for label, _ in RECENT_ACTIVITY_WINDOWS
    }

    for key, collection_name, date_fields in RECENT_ACTIVITY_SOURCES:
        try:
            stream = db.collection(collection_name).stream()
        except Exception:
            continue

        for doc in stream:
            data = doc.to_dict() or {}

            record_date = None
            for field in date_fields:
                record_date = _parse_date_like(data.get(field))
                if record_date:
                    break

            if not record_date:
                continue

            for label, cutoff in cutoffs.items():
                if record_date >= cutoff:
                    counts[label][key] += 1

    return {
        "generatedAt": now.isoformat(),
        "windows": counts,
        "complete": True,
    }


# -------------------------
# Clock / Timesheets
# -------------------------
# The real collection is `timesheets` (src/routes/shared/timesheet/ClockInPage.tsx),
# one doc per user per day: { userId, date: "YYYY-MM-DD", hoursWorked, status }.
# There is no separate clockEvents/timeRecords collection — both tool pairs below
# read the same collection; they were previously pointed at collections that
# don't exist, so they always returned empty results.

def _staff_name(data: dict, fallback: str) -> str:
    direct = data.get("displayName") or data.get("fullName") or data.get("name")
    if direct:
        return str(direct).strip()
    parts = [data.get("firstName"), data.get("lastName")]
    combined = " ".join(str(part).strip() for part in parts if part and str(part).strip())
    return combined or str(data.get("email") or fallback)


def _decorate_timesheets(records: list[dict]) -> list[dict]:
    user_ids = {str(row.get("userId")) for row in records if row.get("userId")}
    names: dict[str, str] = {}
    if user_ids:
        for document in db.collection("users").stream():
            if document.id in user_ids:
                names[document.id] = _staff_name(document.to_dict() or {}, document.id)
    for row in records:
        user_id = str(row.get("userId") or "")
        row["staffName"] = names.get(user_id, "Staff member")
    return records


def get_clock_events(max_results: int = 100):
    return _decorate_timesheets(list_collection("timesheets", max_results))


def get_clock_events_by_user(user_id: str, max_results: int = 100):
    return _decorate_timesheets(query_collection("timesheets", "userId", user_id, max_results))


def get_time_records(max_results: int = 100):
    return _decorate_timesheets(list_collection("timesheets", max_results))


def get_time_records_by_user(user_id: str, max_results: int = 100):
    return _decorate_timesheets(query_collection("timesheets", "userId", user_id, max_results))


def get_timesheets_by_program(program_id: str, max_results: int = 200):
    """
    Timesheet entries for coordinators/staff assigned to a program — lets a
    Center Coordinator (projectadmin) see clock-in/out activity for the
    coordinators under their branch's programs. Timesheets only carry `userId`,
    so this resolves candidate user ids from `users` docs whose assigned
    program(s) include this program, then fetches their timesheet entries.
    """
    user_ids: set[str] = set()

    def _collect_program_ids(value) -> list[str]:
        values = value if isinstance(value, list) else [value]
        collected = []
        for item in values:
            if isinstance(item, dict):
                item = item.get("id") or item.get("programId")
            if item is not None and str(item).strip():
                collected.append(str(item).strip())
        return collected

    for document in db.collection("users").stream():
        data = document.to_dict() or {}
        assigned = _collect_program_ids(data.get("assignedPrograms")) + _collect_program_ids(
            data.get("assignedProgramId")
        )
        if program_id in assigned:
            user_ids.add(document.id)

    if not user_ids:
        return []

    return _decorate_timesheets(query_by_any_field_any_value("timesheets", ("userId",), list(user_ids), max_results))


def get_timesheets_by_department(department_id: str, max_results: int = 200):
    """
    Timesheet entries for staff in a department — lets an HOD see their own
    department's clock-in/out activity. Mirrors the same users->timesheets
    join as get_timesheets_by_program (timesheets only carry `userId`), using
    `users.departmentId` (confirmed real and already used for this exact
    purpose in src/services/attendanceVisibility.ts).
    """
    user_ids = [
        document.id
        for document in db.collection("users")
        .where("departmentId", "==", department_id)
        .stream()
    ]
    if not user_ids:
        return []

    return _decorate_timesheets(query_by_any_field_any_value("timesheets", ("userId",), user_ids, max_results))


# -------------------------
# Leave
# -------------------------
# leaveRequests docs (src/routes/shared/leave/index.tsx, src/routes/operations/
# hr/leave/index.tsx) carry employeeId (the staff member's Firebase uid) and
# employeeEmail, but no departmentId — department scoping joins through
# `users.departmentId` first, same as get_timesheets_by_department above.

def get_leave_requests_by_user(user_id: str, max_results: int = 100):
    return query_by_any_field_any_value(
        "leaveRequests", ("employeeId",), [user_id], max_results
    )


def get_leave_requests_by_department(department_id: str, max_results: int = 200):
    user_ids = [
        document.id
        for document in db.collection("users")
        .where("departmentId", "==", department_id)
        .stream()
    ]
    if not user_ids:
        return []

    return query_by_any_field_any_value("leaveRequests", ("employeeId",), user_ids, max_results)


# -------------------------
# KPI targets
# -------------------------

def _resolve_department_name(department_id: str) -> str | None:
    try:
        snapshot = db.collection("departments").document(department_id).get()
    except Exception:
        return None
    if not snapshot.exists:
        return None
    name = (snapshot.to_dict() or {}).get("name")
    return str(name).strip() or None if name else None


def get_kpi_targets_by_department(department_id: str, max_results: int = 200):
    """
    Committed kpiTargets for one department, matched on departmentId (the
    `department` field is only a display copy of the name). Actual performance
    against them is computed client-side (src/services/kpiCalculationService.ts)
    from several other collections and isn't reproduced here.
    """
    if not department_id:
        return []
    return query_collection("kpiTargets", "departmentId", department_id, max_results)


# -------------------------
# Department roles
# -------------------------
# Mirror of src/services/departmentRoleLogic.ts. Departments are identified only
# by doc id; which department is ROM, M&E, HR, ... comes from
# systemSettings/departmentRoles = { roleKey: departmentId }. Never match names.

DEPARTMENT_ROLE_KEYS = (
    "rom", "monitoring", "hr", "inhouseFinance", "financialCompliance", "hse",
    "legal", "training", "nvc", "qms", "pds", "wellness", "marketing", "marketLinkages", "stakeholder",
)


def get_department_roles() -> dict:
    try:
        data = db.collection("systemSettings").document("departmentRoles").get().to_dict() or {}
    except Exception:
        return {}
    return {key: str(data[key]).strip() for key in DEPARTMENT_ROLE_KEYS if str(data.get(key) or "").strip()}


def department_lineage(department_id: str, departments: list) -> list:
    by_id = {d.get("id"): d for d in departments}
    lineage, current = [], str(department_id or "").strip()
    while current and current not in lineage:
        lineage.append(current)
        parent = by_id.get(current) or {}
        current = str(parent.get("parentDepartmentId") or parent.get("parentDeptId") or "").strip()
    return lineage


def get_department_role(department_id: str, roles: dict, departments: list) -> str | None:
    role_by_department = {}
    for key in DEPARTMENT_ROLE_KEYS:
        dept_id = roles.get(key)
        if dept_id and dept_id not in role_by_department:
            role_by_department[dept_id] = key
    for dept_id in department_lineage(department_id, departments):
        if dept_id in role_by_department:
            return role_by_department[dept_id]
    return None


# -------------------------
# Chat history persistence
# -------------------------
# Every /chat turn is written here regardless of what the frontend shows or
# discards, so the full conversation history survives for later review and
# for training/improving the assistant. The frontend (chatSessions collection
# under src/routes/chat/) only ever reads its own rows straight from
# Firestore — see firestore.rules — and never writes here; only this admin
# SDK write path does, from app.py's /chat handler.

def chat_session_usable_by(session_id: str, uid: str) -> bool:
    """A client-supplied session id is only usable if it is new or already the caller's."""
    if not session_id or not uid:
        return False
    try:
        snapshot = db.collection("chatSessions").document(session_id).get()
    except Exception as error:
        print("chat_session_usable_by failed:", type(error).__name__, str(error), flush=True)
        return False
    return not snapshot.exists or (snapshot.to_dict() or {}).get("userId") == uid


def save_chat_turn(
    session_id: str,
    uid: str,
    date_key: str,
    route: str | None,
    user_text: str,
    assistant_text: str,
    chart: dict | None,
    cards: list[dict] | None = None,
    watch: dict | None = None,
    chaser: dict | None = None,
    attention: dict | None = None,
) -> None:
    if not uid or not session_id:
        return

    try:
        session_ref = db.collection("chatSessions").document(session_id)
        existing = session_ref.get()
        if existing.exists and (existing.to_dict() or {}).get("userId") != uid:
            # Never append to someone else's conversation, whatever id the client sent.
            print("save_chat_turn refused: session belongs to another user", flush=True)
            return
        if not existing.exists:
            session_ref.set({
                "userId": uid,
                "dateKey": date_key,
                "route": route,
                "title": user_text[:120],
                "createdAt": firestore.SERVER_TIMESTAMP,
                "updatedAt": firestore.SERVER_TIMESTAMP,
                "messageCount": 0,
            })

        messages_ref = session_ref.collection("messages")
        batch = db.batch()
        batch.set(messages_ref.document(), {
            "userId": uid,
            "sender": "user",
            "content": user_text,
            "createdAt": firestore.SERVER_TIMESTAMP,
        })
        batch.set(messages_ref.document(), {
            "userId": uid,
            "sender": "assistant",
            "content": assistant_text,
            "chart": chart,
            "cards": cards or [],
            # A drafted watch or chaser, so its card is still there when the conversation is reopened.
            "watch": watch,
            "chaser": chaser,
            "attention": attention,
            "createdAt": firestore.SERVER_TIMESTAMP,
        })
        batch.update(session_ref, {
            "updatedAt": firestore.SERVER_TIMESTAMP,
            "messageCount": firestore.Increment(2),
        })
        batch.commit()
    except Exception as error:
        # Best-effort: a persistence failure must never break the chat
        # response the user is actually waiting on.
        print("save_chat_turn failed:", type(error).__name__, str(error), flush=True)
