---
name: taskora
description: Operate a self-hosted Taskora task manager through the `taskora` CLI (`@maplume/taskora-cli`). Use when the user asks to inspect, triage, schedule, organize, complete, review, or clean up Taskora Tasks, Subtasks, Projects, Areas, Headings, Tags, Smart Lists, Task Dependencies, or Bucket / Hidden List views (Inbox, Today, Tomorrow, Upcoming, Anytime, Someday, Deadlines, Repeating, Logbook, Trash).
---

# Taskora CLI Skill

Use the `taskora` CLI to read and mutate the user's Taskora workspace. All writes go through the Sync Hub and sync live to the user's Web, Desktop, and Android apps.

## 1. Preflight & Authentication

Before issuing domain commands, verify CLI availability and active credentials:

```bash
taskora auth status --json
```

- If `taskora` is not installed: instruct the user to run `npm install -g @maplume/taskora-cli` (or prefix commands with `npx -y @maplume/taskora-cli`).
- If exit code is `3` (missing/invalid credentials): ask the user to either:
  - Set `TASKORA_URL` and `TASKORA_TOKEN` (`tsk_...` created in **Settings → Integrations**), or
  - Run `taskora auth login --url <server-url>` interactively.
- Never print, echo, or commit raw `tsk_...` tokens in transcripts or files.

## 2. Operating Discipline

- **Always pass `--json`**: parse structured JSON from `stdout`; read structured errors from `stderr`.
- **Inspect before mutating**: fetch entity IDs via `view`, `task list`, `project list`, `area list`, `heading list`, `tag list`, or `search` — never invent or guess UUIDs.
- **Check exit codes**:
  - `0` = success
  - `2` = invalid arguments or missing `--yes` confirmation
  - `3` = unauthenticated (401 / missing token)
  - `4` = forbidden (403 — PAT scope insufficient; tell the user which scope is required)
  - `5` = not found (404)
- **Safety boundary for destructive operations**:
  - **Soft deletes** (`task delete`, `project delete`) move items to Trash and are reversible via `restore`; normal `write` PATs allow them.
  - **Permanent hard deletes** (`trash empty`, `area delete`, `heading delete`, `tag delete`, `subtask delete`, `smart-list delete`) require BOTH an explicit confirmation from the user in conversation AND `--yes` on the CLI AND an `admin`-scoped PAT. Never pass `--yes` without explicit user intent.

## 3. Core Domain Rules (Do Not Violate)

- **Scheduled Date vs Deadline**:
  - `--scheduled YYYY-MM-DD` is *when to start* (never overdue; past scheduled dates stay in Today).
  - `--deadline YYYY-MM-DD` is *when it must be done* (can become overdue; `deadline <= today` also pulls the item into Today).
- **Start & Buckets**:
  - `INBOX` is only for unorganized tasks (no project/area/scheduledDate). Setting `projectId`, `areaId`, or `scheduledDate` moves a task out of Inbox into `ANYTIME`.
  - `SOMEDAY` clears `scheduledDate`, `reminderTime`, and `repeatRule`.
  - Buckets (`inbox`, `today`, `tomorrow`, `upcoming`, `anytime`, `someday`, `deadlines`, `repeating`, `logbook`, `trash`) are derived views, not folders.
- **Reminders & Repeat Rules**:
  - `--reminder HH:mm` (account time zone) and `--repeat-json` both require `--scheduled`.
  - Use `task skip <id>` to skip a repeating occurrence without logging it; use `task next-copy <id>` to pre-generate the next instance.
- **Completion vs Cancellation**:
  - `done` = finished (`COMPLETED`); `cancel` = intentionally abandoned (`CANCELLED`, reversible, recorded in Logbook). Neither is deletion.
- **Review**:
  - Review applies to Projects and Areas (never Tasks). Use `review list`, `review done <project|area> <id>`, or `review postpone <project|area> <id> <YYYY-MM-DD>`.

## 4. On-Demand References

Load these only when needed for detailed flags or workflows:
- Command & flag reference: [`references/commands.md`](references/commands.md)
- Playbooks (Inbox triage, daily plan, weekly review, project breakdown): [`references/workflows.md`](references/workflows.md)
- Taskora domain glossary & edge cases: [`references/domain-glossary.md`](references/domain-glossary.md)
