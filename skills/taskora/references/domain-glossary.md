# Taskora Domain Glossary & Edge Cases

- **Area**: Top-level life/work domain holding Projects, Area Headings, and direct Tasks. Hard-deleting an Area permanently deletes the Area and its Headings while moving its Projects and Tasks to Trash.
- **Project**: Actionable container of Tasks and Headings (optionally under an Area or Area Heading). Completed Projects cannot hold open active tasks — reopening or adding an active task automatically reopens the Project.
- **Later Project**: An active, non-trashed Project with `start = SOMEDAY` or `scheduledDate > today`. Its tasks are excluded from Anytime/Someday aggregate feeds.
- **Heading**: Static grouping title inside a Project or Area. Archiving a Heading completes its active tasks (and active projects under an Area) without deriving Repeat Instances; adding/reopening an active item under it automatically unarchives it.
- **Start (`INBOX` / `ANYTIME` / `SOMEDAY`)**: Stored field that combines with `scheduledDate` to place items into Buckets. Any item with `scheduledDate` always has `start = ANYTIME`. Projects never take `INBOX`.
- **Effective Tags**: Filtering by a Tag hits the Tag and all of its descendants (`parentId` tree) across the item's own tags plus inherited Project/Area tags.
- **Repeat Rule**: Stored directly on a Task or Project (no separate template entity). Completing a repeating item derives the next Repeat Instance automatically. Editing `scheduledDate` alone creates a Repeat Exception (keeps rhythm via `occurrenceDate`).
- **Task Dependency (`blockedByIds`)**: Explicit DAG of predecessor Task IDs. A task with an active non-trashed predecessor is blocked; completing, cancelling, or trashing the predecessor unblocks it. Cycles and self-dependencies are rejected.
- **Logging Mode (`IMMEDIATE` / `DAILY` / `MANUAL`)**: Controls when settled (`COMPLETED` / `CANCELLED`) items leave active views for Logbook. Use `taskora log-completed` to advance the watermark in manual/daily modes.
- **Smart List**: User-defined dynamic query view matching active, non-trashed Tasks via a nested `AND` / `OR` / `NOT` rule tree (max depth 4, max 50 nodes). Hard-deleting a Smart List never deletes any Tasks.
