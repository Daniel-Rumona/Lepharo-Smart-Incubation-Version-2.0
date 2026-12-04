# Duplicate intervention records: cleanup plan

Status (4 Dec 2026): **phases 0, 1 and 2 done; phase 3 waiting on Wellness.**

- Phase 0: the assignments page skips SMEs who already have the recurring intervention for the cycle (checks Firestore at save time).
- Phases 1–2 applied on `lph-smart-inc` from a fresh plan (`scripts/duplicate-interventions-plan-lph-smart-inc-1796355346955.json`): 106 copies deleted, 11 appointments moved to the kept record (marked `duplicateCleanupFrom`). Log with every deleted record and each appointment's before state: `scripts/duplicate-interventions-apply-lph-smart-inc-phaseall-applied-1796355688832.json`.
- Skipped 1 Lephalale copy: two kept records use it as their `groupProgressSourceAssignmentId`.
- Left: 18 SRMCDT October Wellness copies holding work (MOV documents, sessions, feedback) for phase 3, plus that Lephalale copy. Plan after cleanup: `scripts/duplicate-interventions-plan-lph-smart-inc-1796356101362.json`.
- Check: October SRMCDT still reports Wellness 56 (249 interventions in all).

Original plan below.

## What is wrong

Some SMEs have the same recurring intervention saved more than once for the same cycle (same programme, department, SME, intervention, sub-intervention and `cycleKey`). The reports now count each one once (`dedupeAssignments` in `src/utils/reportGroupAssignments.ts`), but the copies are still in `assignedInterventions` and other screens may still count them.

Plan run on `lph-smart-inc`: `scripts/duplicate-interventions-plan-lph-smart-inc-1796216814218.json` (read-only; holds a full backup of every record involved). Re-run with `scripts/plan-duplicate-interventions.ts` before acting, since data changes daily.

| Where | Sets | Copies | Safe to delete | Re-point, then delete | Merge |
|---|---|---|---|---|---|
| SRMCDT · Wellness · Educational Workshop · Oct 2026 | 56 | 112 | 94 | 8 | 10 |
| Lephalale ESD · Wellness · Educational Workshop · Nov 2026 | 11 | 11 | 0 | 11 | 0 |
| SRMCDT · HSE · Health & Safety File · Aug 2026 | 1 | 1 | 0 | 1 | 0 |
| SRMCDT · Financial Compliance · Bookkeeping & Accounting · Nov 2025 | 1 | 1 | 1 | 0 | 0 |
| **Total** | **69** | **125** | **95** | **20** | **10** |

## How it happened

The October Wellness group was assigned three times on 5 October 2026, at 23:18:44, 23:22:22 and 23:25:51 (SAST), 56 SMEs each. The Save button is disabled while saving, so these were separate submits a few minutes apart, not a double click. The assignments page (`src/routes/operations/assignments/index.tsx`, around line 3307) builds a new id with a timestamp every time and has no check for an SME who already has the same recurring intervention in the current cycle; it only checks earlier cycles left open. Lephalale's November workshop shows the same pattern (copies created 2 November, kept records 30 November).

Sessions later attached to different copies: the first batch got the October session (MOVs and SME feedback, 6–9 Oct), the second batch got the 3 November and 1 December sessions. That is why 10 SMEs have real work on two copies.

## The record kept

The one the reports already count: completed first, then in progress, then the most recently completed or created. For the 10 merge cases this is usually the second batch (completed later), while the first batch holds the October session.

## Phases

**0. Stop new duplicates (code).** On the assignments page, skip any SME who already has an active record for the same recurring intervention, sub-intervention and cycle, and say so ("12 SMEs already have this for October 2026 and were skipped"). Without this, cleaning up only lasts until the next resubmit.

**1. Delete the 95 safe copies.** Nothing points at them (no MOV document, appointment, query, follow-up or MOV pack) and they hold nothing the kept record lacks: no completion, sessions, feedback or MOV. Script writes the backup first, deletes in batches, and logs each id.

**2. Re-point and delete 20 copies.** Each is referenced only by an appointment (a session invitation) and holds no work. Move the appointment's `assignedInterventionId` to the kept record, then delete the copy. 20 appointment updates, 20 deletes.

**3. Merge 10 SMEs (October Wellness).** Both copies hold work: each has its own MOV document, and some have a logged session or SME feedback. Two options:
- **Leave them.** The reports already count one per SME; screens that list records will show two for these 10 SMEs.
- **Merge.** Move the copy's MOV document, appointment and feedback onto the kept record, keep the earliest completion date and the higher session count, then delete the copy. This changes MOV documents M&E has already seen, so the Wellness HOD should confirm first.

Recommendation: do 0, 1 and 2; leave 3 until Wellness confirms the merge.

## Undo

Every phase restores from the plan file's `backup` (records exactly as stored, timestamps preserved) plus each phase's own log of changed appointments. Deleted records are re-created with their original ids.

## Checks after each phase

- Re-run the plan script: phase 1 and 2 copies gone, nothing new flagged.
- October SRMCDT M&E report still shows 250 interventions and Wellness 56 (the reports already de-duplicate, so the numbers must not move).
- The Wellness group page for October still shows 56 SMEs and its sessions.
