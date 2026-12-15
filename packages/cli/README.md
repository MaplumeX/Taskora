# @maplume/taskora-cli

Command-line interface and bundled Agent Skill for [Taskora](https://github.com/MaplumeX/Taskora).

## Installation

```bash
npm install -g @maplume/taskora-cli
# or run without installing globally
npx @maplume/taskora-cli --help
```

## Quick start

```bash
# Sign in with email/password (mints a dedicated Personal Access Token)
taskora auth login --url https://your-taskora-host

# Or save an existing Personal Access Token created in Taskora Settings → Integrations
taskora auth login --url https://your-taskora-host --token tsk_...

# Query Today as machine-readable JSON
taskora view today --json

# Add a task
taskora task add "Prepare quarterly review" --scheduled 2026-12-20 --reminder 09:30

# Install the bundled Agent Skill for Claude Code / Codex / Cursor / Agents
taskora skill install --target all
```

## Environment variables

- `TASKORA_URL`: Server base URL (with or without `/api/v1`)
- `TASKORA_TOKEN`: Personal Access Token (`tsk_...`)
- `TASKORA_PROFILE`: Config profile name (defaults to `default`)
- `TASKORA_CONFIG_PATH`: Custom path for `config.json`
