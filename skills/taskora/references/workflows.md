# Common Agent Workflows

## 1. Daily Briefing (Today + Deadlines + Review)

1. Run in parallel:
   - `taskora auth status --json` (confirm user's `timeZone`)
   - `taskora view today --json`
   - `taskora view tomorrow --json`
   - `taskora view deadlines --json`
   - `taskora review list --json`
2. Highlight overdue deadlines first (`dueDate < today`), then scheduled Today items (noting any blocked tasks via `blockedByIds`), then tomorrow's load and pending Reviews.

## 2. Inbox Triage

1. Fetch context: `taskora view inbox --json`, `taskora project list --view all --json`, `taskora area list --json`, `taskora tag list --json`.
2. For each Inbox task, propose or apply:
   - Assign to a Project (`--project`) or Area (`--area`)
   - Schedule (`--scheduled YYYY-MM-DD`, optional `--reminder HH:mm`), defer (`--start SOMEDAY`), or keep actionable without date (`--start ANYTIME`)
   - Set `--deadline` only for hard external due dates
   - Attach existing `--tag` IDs
3. Remember: assigning a Project, Area, or Scheduled Date automatically moves the task out of Inbox into `ANYTIME`.

## 3. Project Breakdown with Dependencies

1. Create the Project (`taskora project add ... --json`) and optional Headings (`taskora heading add ... --project <pid> --json`).
2. Create tasks sequentially or capture returned IDs, then chain predecessors using `--blocked-by <predecessorId>` (the server rejects cycles).
3. Avoid marking dependent tasks as blocked if they can genuinely run in parallel.

## 4. Guided Review Session

1. Call `taskora review list --json`.
2. For each due `project` or `area`:
   - Inspect its contents (`taskora project get <id> --json` + `taskora task list --project <id> --json`, or `taskora area get <id> --json`).
   - Check whether the project has a clear next action, stale deadlines, or should be completed / moved to Someday.
   - Once reviewed with the user, call `taskora review done <project|area> <id> --json` (or `taskora review postpone <project|area> <id> <YYYY-MM-DD> --json` if deferred).
