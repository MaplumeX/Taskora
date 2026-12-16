# Taskora CLI Command Reference

Always include `--json` when calling commands programmatically. Global flags `--url`, `--token`, `--profile`, `--json` may appear before or after subcommands.

## Views, Search, Logbook & Trash

```bash
# Bucket & Hidden List views:
# inbox | today | tomorrow | upcoming | anytime | someday | deadlines | repeating | logbook | trash
taskora view today --json
taskora view deadlines --json
taskora view repeating --json

# Search tasks (optionally include logbook/extended matches and AND-filter by tag ids)
taskora search "quarterly" --extended --tag <tagId> --json

# Move unlogged settled items into Logbook (Logging Mode: daily/manual)
taskora log-completed --json

# Permanently empty Trash (requires user approval + admin PAT)
taskora trash empty --yes --json
```

## Tasks & Subtasks

```bash
taskora task list --view inbox --json
taskora task list --project <projectId> --completed --json
taskora task get <taskId> --json

taskora task add "Draft Q4 roadmap" \
  --notes "Align with engineering leads" \
  --scheduled 2026-12-20 \
  --reminder 09:30 \
  --deadline 2026-12-24 \
  --project <projectId> \
  --tag <tagId1> --tag <tagId2> \
  --blocked-by <predecessorTaskId> \
  --repeat-json '{"unit":"week","interval":1,"weekdays":[1],"anchor":"scheduled"}' \
  --json

taskora task update <taskId> --title "New title" --scheduled 2026-12-21 --json
taskora task update <taskId> --scheduled null --reminder null --json
taskora task update <taskId> --start SOMEDAY --json
taskora task update <taskId> --clear-tags --clear-blocked-by --json

taskora task done <taskId> --json
taskora task reopen <taskId> --json
taskora task cancel <taskId> --json
taskora task uncancel <taskId> --json
taskora task delete <taskId> --json          # soft delete -> Trash
taskora task restore <taskId> --json         # Put Back from Trash
taskora task skip <taskId> --json            # Skip Occurrence (repeating)
taskora task next-copy <taskId> --json       # Pre-derive next Repeat Instance
taskora task duplicate <taskId> --json
taskora task convert <taskId> --json         # Convert task -> new Project
taskora task reorder <id1> <id2> <id3> --json

# Subtasks
taskora subtask add <taskId> "Review metrics" --json
taskora subtask done <subtaskId> --json
taskora subtask reopen <subtaskId> --json
taskora subtask cancel <subtaskId> --json
taskora subtask uncancel <subtaskId> --json
taskora subtask reorder <taskId> <sub1> <sub2> --json
taskora subtask delete <subtaskId> --yes --json  # hard delete (admin PAT)
```

## Projects, Areas, Headings & Tags

```bash
# Projects (--view active | all | logged)
taskora project list --view all --json
taskora project list --view logged --json
taskora project get <projectId> --json
taskora project add "Launch v2" --area <areaId> --deadline 2027-01-15 --json
taskora project update <projectId> --start SOMEDAY --json
taskora project done <projectId> --settle completed --json   # or --settle cancelled
taskora project reopen <projectId> --json
taskora project delete <projectId> --json                    # soft delete -> Trash
taskora project restore <projectId> --json
taskora project duplicate <projectId> --json
taskora project skip <projectId> --json
taskora project next-copy <projectId> --json
taskora project reorder <p1> <p2> --json

# Areas
taskora area list --json
taskora area get <areaId> --json
taskora area add "Engineering" --notes "Core team initiatives" --json
taskora area update <areaId> --title "Platform Engineering" --json
taskora area reorder <a1> <a2> --json
taskora area delete <areaId> --yes --json                    # hard delete (admin PAT)

# Headings (inside a Project or Area)
taskora heading list --project <projectId> --include-archived --json
taskora heading list --area <areaId> --json
taskora heading add "Phase 1" --project <projectId> --json
taskora heading update <headingId> "Phase 1: Discovery" --json
taskora heading move <headingId> --project <targetProjectId> --json
taskora heading archive <headingId> --json
taskora heading unarchive <headingId> --json
taskora heading convert <headingId> --json
taskora heading delete <headingId> --yes --json              # hard delete (admin PAT)

# Tags (hierarchical via --parent)
taskora tag list --json
taskora tag add "Deep Work" --color "#3B82F6" --json
taskora tag update <tagId> --parent <parentTagId> --json
taskora tag reorder <g1> <g2> --json
taskora tag delete <tagId> --yes --json                      # hard delete (admin PAT)
```

## Review

```bash
taskora review list --json
taskora review done project <projectId> --json
taskora review done area <areaId> --json
taskora review postpone project <projectId> 2026-12-28 --json
```

## Smart Lists

```bash
taskora smart-list list --json
taskora smart-list show <smartListId> --json
taskora smart-list tasks <smartListId> --json
taskora smart-list create "Due This Week" \
  --icon clock --color amber \
  --rules-json '{"type":"group","combinator":"OR","children":[{"type":"condition","field":"dueDate","op":"overdue"},{"type":"condition","field":"dueDate","op":"nextDays","days":7}]}' \
  --json
taskora smart-list update <smartListId> --no-show-count --json
taskora smart-list reorder <id1> <id2> --json
taskora smart-list delete <smartListId> --yes --json           # hard delete (admin PAT; tasks untouched)
```
