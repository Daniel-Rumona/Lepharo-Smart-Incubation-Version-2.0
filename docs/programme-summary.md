# Programme summary

One saved record per programme with the counts screens, reports and messages keep
recalculating: SMEs and their groups, needs-attention levels, interventions by
lifecycle, department and month, monthly MOV packs by stage, compliance and
business totals. Read one document instead of downloading and adding up whole
collections.

| Document | Holds |
| --- | --- |
| `programmeSummaries/{programId}` | one programme |
| `programmeSummaries/all` | every programme together (also counts records with no programme) |

## When it is rebuilt

- **Hourly, 06:00–18:00** (Africa/Johannesburg): `programmeSummaryRefresh`. The 06:00
  run follows `digitalTwinNightly` (05:30), whose saved records supply the SME figures.
- **On demand**: the `refreshProgrammeSummaries` callable (staff roles, at most every
  two minutes; a second call inside that window returns the saved record).
- Every run reads each source once (programs, departments, applications,
  assignedInterventions, consolidatedMOVs, digitalTwins) and rewrites every summary.
- `calculatedAt` (ISO) says how fresh a record is; `systemHeartbeats/programmeSummaryRefresh`
  records the last run and any error.

## How it counts

- Code: `functions/src/twin/programmeSummary.ts` (pure, tested in
  `programmeSummary.test.cjs`); Firestore I/O in `functions/src/programmeSummary.ts`.
- Assignments are de-duplicated and classified by the same code the dashboards use:
  `functions/src/twin/assignmentCounting.ts` and `lifecycle.ts`, re-exported to the web
  app by `src/services/assignedInterventionService.ts`. A tile and the summary cannot
  count differently.
- `interventions.byMonth` and `byDepartment[].byMonth` bucket each assignment by the
  month it was assigned (assignedAtResolved → assignedAt → createdAt → startDate), in
  South African time, with its lifecycle as of `calculatedAt`. Adding the months of a
  reporting window gives the dashboard's tiles for that window.
- MOV packs are staged as in the MOV workspace: `draft` (not submitted), `withCc`,
  `withMe`, `verified`.
- SME figures (groups, needs attention, growth, evidence, compliance, plans, business)
  add up the saved digital twins, so they are as of the 05:30 twin run.
- The full field list, with a comment on each, is the `ProgrammeSummary` type.

## Reading it

**Web app** (`src/services/programmeSummaryService.ts`):

```ts
const { summary, loading } = useProgrammeSummary(activeProgramId) // live; cached copy first
const summary = await getProgrammeSummary(programId)                // one read
const counts = interventionCountsFor(summary, dateRange)            // null for part-month windows
```

**Cloud Functions** (`functions/src/programmeSummary.ts`):

```ts
const summary = await readProgrammeSummary(programId) // or no id for every programme
```

**AI backend** (`ai-backend/firestore_tools.py`): `get_programme_summary(program_id)`,
registered as a page tool on the Operations dashboard and Reports pages.

A summary is `null` until the first run after deploying; screens must keep working
(fall back to their live path) when it is missing.

## Access

`firestore.rules`: staff read every summary; funders and government viewers read only
the programmes on their users document, never `all`. Nobody writes from a browser.

## Deploying

Functions (`programmeSummaryRefresh`, `refreshProgrammeSummaries`) and rules deploy
together. Run `refreshProgrammeSummaries` once afterwards, or wait for the next hour.
Cost: each run reads every document in the six collections once — 13 runs a day,
roughly what 13 dashboard loads used to cost, instead of one per page view.
